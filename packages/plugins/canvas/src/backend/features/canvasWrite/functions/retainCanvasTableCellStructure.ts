import { JsonValueSchema, type JsonValue } from '@app/schemas';
import {
  isPortableMarkdownTableCellBlock,
  parseMarkdownDocument,
  serializeMarkdownDocument,
} from '@linnya/markdown-document-core';
import {
  CanvasTextDocumentSchema,
  type CanvasContentNode,
  type CanvasTextDocument,
} from '../../../../shared';

const PLACEHOLDER_START = '\uE010';
const PLACEHOLDER_TAG = 'REFPROJ';
const PLACEHOLDER_END = '\uE011';

interface OldCellPool {
  readonly blocks: CanvasContentNode[][];
  next: number;
}

function encodeHex(text: string): string {
  let result = '';
  for (let index = 0; index < text.length; index += 1) {
    result += text.charCodeAt(index).toString(16).padStart(4, '0');
  }
  return result;
}

/** 引用只按目标文档和块身份参与比较，不把会随接纳变化的 referenceId 写进投影键。 */
function createReferencePlaceholder(node: CanvasContentNode): string {
  const documentId = node.attrs?.documentId;
  const blockId = node.attrs?.blockId;
  if (typeof documentId !== 'string') throw new Error('document_reference_missing_document_id');
  if (blockId !== undefined && blockId !== null && typeof blockId !== 'string') {
    throw new Error('document_reference_invalid_block_id');
  }
  const blockPart = typeof blockId === 'string' ? `s${encodeHex(blockId)}` : 'n';
  return `${PLACEHOLDER_START}${PLACEHOLDER_TAG}${encodeHex(documentId)}.${blockPart}${PLACEHOLDER_END}`;
}

/** 字面文本里的起始符加倍，保证它不会和替换引用得到的占位文字相等。 */
function escapeLiteralText(text: string): string {
  return text.split(PLACEHOLDER_START).join(`${PLACEHOLDER_START}${PLACEHOLDER_START}`);
}

function prepareCellProjection(node: CanvasContentNode): CanvasContentNode {
  if (node.type === 'documentReference') {
    return { type: 'text', text: createReferencePlaceholder(node) };
  }
  if (node.type === 'text' && typeof node.text === 'string') {
    return { ...node, text: escapeLiteralText(node.text) };
  }
  if (!node.content) return node;
  return { ...node, content: node.content.map(prepareCellProjection) };
}

/** 单独放进最小表格往返一次，取回格子内容的规范 Markdown 投影键。 */
function projectCellKey(blocks: readonly CanvasContentNode[]): string {
  const document = {
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [{ type: 'tableHeader', content: blocks.map(prepareCellProjection) }],
          },
        ],
      },
    ],
  };
  const markdown = serializeMarkdownDocument(JsonValueSchema.parse(document));
  const parsed = CanvasTextDocumentSchema.parse(parseMarkdownDocument(markdown));
  const table = parsed.content[0];
  if (!table || table.type !== 'table') throw new Error('projected_table_missing');
  const row = table.content?.[0];
  if (!row || row.type !== 'tableRow') throw new Error('projected_table_row_missing');
  const cell = row.content?.[0];
  if (!cell || (cell.type !== 'tableCell' && cell.type !== 'tableHeader') || !cell.content) {
    throw new Error('projected_table_cell_missing');
  }
  return JSON.stringify(cell.content);
}

function collectComplexCellBlocks(
  node: CanvasContentNode,
  result: CanvasContentNode[][]
): void {
  if (node.type === 'table') {
    for (const row of node.content ?? []) {
      if (row.type !== 'tableRow') continue;
      for (const cell of row.content ?? []) {
        if (cell.type !== 'tableCell' && cell.type !== 'tableHeader') continue;
        const blocks = cell.content;
        if (blocks?.some(block => !isPortableMarkdownTableCellBlock(block.type))) {
          result.push(blocks);
        }
      }
    }
    return;
  }
  for (const child of node.content ?? []) collectComplexCellBlocks(child, result);
}

function collectReferenceIds(blocks: readonly CanvasContentNode[]): JsonValue[] {
  return blocks.flatMap(node =>
    node.type === 'documentReference'
      ? [node.attrs?.referenceId ?? null]
      : collectReferenceIds(node.content ?? [])
  );
}

/**
 * 结构用旧的，引用编号用这次接纳分配的：同一文档在卡片别处也被引用时，旧编号可能已经分给了那一处，
 * 原样带回会让一张卡里出现两个相同编号。投影键相同保证两边的引用数量和顺序一致。
 */
function restoreBlocks(
  oldBlocks: readonly CanvasContentNode[],
  newBlocks: readonly CanvasContentNode[]
): CanvasContentNode[] {
  const referenceIds = collectReferenceIds(newBlocks);
  let next = 0;
  const restore = (node: CanvasContentNode): CanvasContentNode => {
    if (node.type === 'documentReference') {
      return { ...node, attrs: { ...node.attrs, referenceId: referenceIds[next++] } };
    }
    return node.content ? { ...node, content: node.content.map(restore) } : node;
  };
  return oldBlocks.map(restore);
}

function retainNewCell(
  cell: CanvasContentNode,
  pools: ReadonlyMap<string, OldCellPool>
): CanvasContentNode {
  if (cell.type !== 'tableCell' && cell.type !== 'tableHeader') return cell;
  const blocks = cell.content;
  if (!blocks) return cell;
  const pool = pools.get(projectCellKey(blocks));
  if (!pool || pool.next >= pool.blocks.length) return cell;
  const oldBlocks = pool.blocks[pool.next];
  pool.next += 1;
  return { ...cell, content: restoreBlocks(oldBlocks, blocks) };
}

function retainInNode(
  node: CanvasContentNode,
  pools: ReadonlyMap<string, OldCellPool>
): CanvasContentNode {
  if (node.type === 'table') {
    if (!node.content) return node;
    return {
      ...node,
      content: node.content.map(row =>
        row.type !== 'tableRow' || !row.content
          ? row
          : {
              ...row,
              content: row.content.map(cell => retainNewCell(cell, pools)),
            }
      ),
    };
  }
  if (!node.content) return node;
  return { ...node, content: node.content.map(child => retainInNode(child, pools)) };
}

/**
 * 整篇替换时按 Markdown 投影键找回旧格子里无法由 Markdown 完整表达的内容块。
 * 同键旧格子按出现顺序逐个匹配，改过的格子投影键不同，继续使用新正文。
 */
export function retainCanvasTableCellStructure(
  current: CanvasTextDocument,
  next: CanvasTextDocument
): CanvasTextDocument {
  const complexCellBlocks: CanvasContentNode[][] = [];
  collectComplexCellBlocks(current, complexCellBlocks);
  if (complexCellBlocks.length === 0) return next;

  // 空标题这类格子写成 Markdown 后与普通空格子无法区分，也没有内容可保，不参与匹配。
  const emptyCellKey = projectCellKey([{ type: 'paragraph' }]);
  const pools = new Map<string, OldCellPool>();
  for (const blocks of complexCellBlocks) {
    const key = projectCellKey(blocks);
    if (key === emptyCellKey) continue;
    const pool = pools.get(key);
    if (pool) pool.blocks.push(blocks);
    else pools.set(key, { blocks: [blocks], next: 0 });
  }
  return { ...next, content: next.content.map(child => retainInNode(child, pools)) };
}
