/**
 * @file markdownBlockProjection.ts
 * @description 将 Markdown 文档内部块结构投影为稳定的块级 Markdown。
 */

import { generateRefMapWithCollisionCheck } from 'src/shared/utils/refIdGenerator';
import {
  serializeRootBlockToMarkdown,
  type MarkdownInlineNodeProjector,
  type MarkdownInlineTextProjector,
} from '../features/normalization/markdownJsonSerializer';
import { isRecord } from '@linnya/foundation';

export function isValidDocumentBlockId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

export interface FlattenedMarkdownBlock {
  readonly index: number;
  readonly blockId: string;
  readonly ref: string;
  readonly text: string;
  readonly html?: true;
  /** 仅列表项携带；旧 JSON 无属性时按既有松散投影，不猜测原始空行。 */
  readonly listSeparatorBefore?: 'tight' | 'loose';
}

interface ProseMirrorNode {
  readonly type?: unknown;
  readonly attrs?: unknown;
  readonly content?: unknown;
}

function asNode(value: unknown): ProseMirrorNode | null {
  return isRecord(value) ? value : null;
}

function getAttrs(node: ProseMirrorNode | null): Record<string, unknown> {
  return isRecord(node?.attrs) ? node.attrs : {};
}

function getContent(node: ProseMirrorNode | null): unknown[] {
  return Array.isArray(node?.content) ? node.content : [];
}

function extractMarkdownFromRootBlock(
  root: ProseMirrorNode | null,
  projectInlineText?: MarkdownInlineTextProjector,
  projectInlineNode?: MarkdownInlineNodeProjector,
  includeAnnotations?: boolean,
): string {
  return serializeRootBlockToMarkdown(root, {
    projectInlineText,
    projectInlineNode,
    includeAnnotations,
  });
}

export function flattenMarkdownDocumentBlocks(
  content: unknown,
  options: {
    readonly projectInlineText?: MarkdownInlineTextProjector;
    readonly projectInlineNode?: MarkdownInlineNodeProjector;
    readonly includeAnnotations?: boolean;
    /** 仅需要正文文本（如 VFS/grep 读取）时跳过每块 SHA-256 短引用生成。 */
    readonly skipBlockRefs?: boolean;
  } = {}
): FlattenedMarkdownBlock[] {
  const doc = asNode(content);
  if (!doc) return [];

  const tempBlocks: Array<Omit<FlattenedMarkdownBlock, 'ref'>> = [];
  const blockIds: string[] = [];
  const admittedBlockIds = new Set<string>();
  let index = 0;

  for (const rawNode of getContent(doc)) {
    const node = asNode(rawNode);
    if (!node || node.type !== 'rootBlock') continue;

    index += 1;
    const rawBlockId = getAttrs(node)['id'];
    if (!isValidDocumentBlockId(rawBlockId)) {
      throw new Error(`Markdown root block ${index} is missing its admitted block identity`);
    }
    const blockId = rawBlockId;
    if (admittedBlockIds.has(blockId)) {
      throw new Error(`Markdown root block ${index} repeats block identity ${blockId}`);
    }
    admittedBlockIds.add(blockId);
    blockIds.push(blockId);
    const child = asNode(getContent(node)[0]);
    const spacing = getAttrs(child).separatorBefore;
    tempBlocks.push({
      ...(child?.type === 'listItemBlock' ? { listSeparatorBefore: spacing === 'tight' ? 'tight' : 'loose' } : {}),
      ...(child?.type === 'htmlBlock' ? { html: true as const } : {}),
      index,
      blockId,
      text: extractMarkdownFromRootBlock(
        node,
        options.projectInlineText,
        options.projectInlineNode,
        options.includeAnnotations,
      ),
    });
  }

  if (options.skipBlockRefs) {
    return tempBlocks.map(block => ({ ...block, ref: '' }));
  }

  const refMap = generateRefMapWithCollisionCheck(blockIds);
  return tempBlocks.map(block => {
    const ref = refMap.get(block.blockId);
    if (!ref) {
      throw new Error(`Markdown root block is missing its generated reference: ${block.blockId}`);
    }
    return { ...block, ref };
  });
}

/** 列表相邻项的行间隔属于正文语义；跨块类型仍保留段落边界。 */
export function markdownBlockSeparator(previous: FlattenedMarkdownBlock | undefined, current: FlattenedMarkdownBlock): string {
  return previous?.listSeparatorBefore && current.listSeparatorBefore === 'tight' ? '\n' : '\n\n';
}

export function serializeMarkdownBlocks(blocks: readonly FlattenedMarkdownBlock[]): string {
  let text = '';
  let previous: FlattenedMarkdownBlock | undefined;
  for (const block of blocks) {
    const part = block.text;
    if (!part) continue;
    if (previous) text += markdownBlockSeparator(previous, block);
    text += part;
    previous = block;
  }
  return text;
}
