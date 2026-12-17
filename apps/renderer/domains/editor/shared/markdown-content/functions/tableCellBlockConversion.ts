import type { Node as ProseMirrorNode, Schema } from '@tiptap/pm/model';
import { Fragment } from '@tiptap/pm/model';
import { isPortableMarkdownTableCellBlock } from '@linnya/markdown-document-core';
import { isMarkdownTableCellNode } from './tableCellLocations';

function createParagraph(schema: Schema, content: Fragment = Fragment.empty): ProseMirrorNode {
  return schema.nodes.paragraph.create(null, content);
}

function createTextParagraph(schema: Schema, text: string): ProseMirrorNode {
  return createParagraph(schema, text.length > 0 ? Fragment.from(schema.text(text)) : Fragment.empty);
}

function prependTextToParagraph(schema: Schema, paragraph: ProseMirrorNode, prefix: string): ProseMirrorNode {
  if (prefix.length === 0) return paragraph;
  return createParagraph(schema, Fragment.from(schema.text(prefix)).append(paragraph.content));
}

function convertCodeBlock(node: ProseMirrorNode, schema: Schema): ProseMirrorNode[] {
  return node.textContent.split(/\r\n|\r|\n/).map(line => createTextParagraph(schema, line));
}

function convertBlockMath(node: ProseMirrorNode, schema: Schema): ProseMirrorNode[] {
  const latex: unknown = node.attrs.latex;
  if (typeof latex !== 'string') throw new Error('markdown_math_source_invalid');
  const inlineMath = schema.nodes.inlineMath.create({
    latex: latex.replace(/\r\n|\r|\n/g, ' '),
  });
  return [createParagraph(schema, Fragment.from(inlineMath))];
}

function convertHtmlBlock(node: ProseMirrorNode, schema: Schema): ProseMirrorNode[] {
  const source: unknown = node.attrs.source;
  if (typeof source !== 'string') throw new Error('markdown_html_source_invalid');
  return source.split(/\r\n|\r|\n/).map(line => createTextParagraph(schema, line));
}

function listItemPrefix(list: ProseMirrorNode, item: ProseMirrorNode, index: number): string {
  if (list.type.name === 'taskList') return item.attrs.checked === true ? '[x] ' : '[ ] ';
  if (list.type.name === 'orderedList') {
    const start: unknown = list.attrs.start;
    const first = typeof start === 'number' ? start : 1;
    return `${first + index}. `;
  }
  return '- ';
}

function isListWrapper(node: ProseMirrorNode): boolean {
  return (
    node.type.name === 'bulletList' ||
    node.type.name === 'orderedList' ||
    node.type.name === 'taskList'
  );
}

function convertListItem(
  item: ProseMirrorNode,
  prefix: string,
  schema: Schema,
): ProseMirrorNode[] {
  const result: ProseMirrorNode[] = [];
  let pendingPrefix = prefix;
  item.forEach(child => {
    if (isListWrapper(child)) {
      if (pendingPrefix.length > 0 && result.length === 0) {
        result.push(createTextParagraph(schema, pendingPrefix));
        pendingPrefix = '';
      }
      result.push(...convertList(child, schema));
      return;
    }
    for (const block of convertBlocksForMarkdownTableCell([child], schema)) {
      if (pendingPrefix.length > 0 && block.type.name === 'paragraph') {
        result.push(prependTextToParagraph(schema, block, pendingPrefix));
        pendingPrefix = '';
      } else {
        result.push(block);
      }
    }
  });
  if (pendingPrefix.length > 0 && result.length === 0) {
    result.push(createTextParagraph(schema, pendingPrefix));
  }
  return result;
}

function convertList(list: ProseMirrorNode, schema: Schema): ProseMirrorNode[] {
  const result: ProseMirrorNode[] = [];
  let index = 0;
  list.forEach(item => {
    result.push(...convertListItem(item, listItemPrefix(list, item, index), schema));
    index += 1;
  });
  return result.length > 0 ? result : [createParagraph(schema)];
}

function convertTableRowContent(
  row: ProseMirrorNode,
  schema: Schema,
  extraBlocks: ProseMirrorNode[],
): ProseMirrorNode[] {
  const rowContent: ProseMirrorNode[] = [];
  let cellIndex = 0;
  row.forEach(cell => {
    if (cellIndex > 0) rowContent.push(schema.text('\t'));
    cellIndex += 1;
    if (!isMarkdownTableCellNode(cell)) {
      if (cell.textContent.length > 0) rowContent.push(schema.text(cell.textContent));
      return;
    }
    const cellBlocks: ProseMirrorNode[] = [];
    cell.forEach(child => cellBlocks.push(child));
    const convertedBlocks = convertBlocksForMarkdownTableCell(cellBlocks, schema);
    let firstParagraph = true;
    for (const block of convertedBlocks) {
      if (block.type.name !== 'paragraph') {
        extraBlocks.push(block);
        continue;
      }
      if (!firstParagraph) rowContent.push(schema.nodes.hardBreak.create());
      firstParagraph = false;
      block.forEach(inline => rowContent.push(inline));
    }
  });
  return rowContent;
}

function convertTableToParagraphs(table: ProseMirrorNode, schema: Schema): ProseMirrorNode[] {
  const paragraphs: ProseMirrorNode[] = [];
  const extraBlocks: ProseMirrorNode[] = [];
  table.forEach(row => {
    if (row.type.name !== 'tableRow') {
      paragraphs.push(...convertBlocksForMarkdownTableCell([row], schema));
      return;
    }
    const rowContent = convertTableRowContent(row, schema, extraBlocks);
    paragraphs.push(createParagraph(schema, Fragment.fromArray(rowContent)));
  });
  return paragraphs.length > 0 ? [...paragraphs, ...extraBlocks] : [createParagraph(schema)];
}

function convertUnknownBlock(node: ProseMirrorNode, schema: Schema): ProseMirrorNode[] {
  if (node.isTextblock) return [createParagraph(schema, node.content)];
  if (node.childCount > 0) {
    const children: ProseMirrorNode[] = [];
    node.forEach(child => children.push(...convertBlocksForMarkdownTableCell([child], schema)));
    return children.length > 0 ? children : [createParagraph(schema)];
  }
  return [createTextParagraph(schema, node.textContent)];
}

export function convertBlocksForMarkdownTableCell(
  blocks: readonly ProseMirrorNode[],
  schema: Schema,
): ProseMirrorNode[] {
  const result: ProseMirrorNode[] = [];
  for (const node of blocks) {
    if (isPortableMarkdownTableCellBlock(node.type.name)) {
      result.push(node);
      continue;
    }
    switch (node.type.name) {
      case 'heading':
        result.push(createParagraph(schema, node.content));
        break;
      case 'blockquote': {
        const children: ProseMirrorNode[] = [];
        node.forEach(child => children.push(child));
        const converted = convertBlocksForMarkdownTableCell(children, schema);
        result.push(...(converted.length > 0 ? converted : [createParagraph(schema)]));
        break;
      }
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        result.push(...convertList(node, schema));
        break;
      case 'listItem':
      case 'taskItem':
        result.push(...convertListItem(
          node,
          node.type.name === 'taskItem'
            ? (node.attrs.checked === true ? '[x] ' : '[ ] ')
            : '- ',
          schema,
        ));
        break;
      case 'codeBlock':
        result.push(...convertCodeBlock(node, schema));
        break;
      case 'blockMath':
        result.push(...convertBlockMath(node, schema));
        break;
      case 'horizontalRule':
        result.push(createTextParagraph(schema, '---'));
        break;
      case 'table':
        result.push(...convertTableToParagraphs(node, schema));
        break;
      case 'fileHtmlBlock':
        result.push(...convertHtmlBlock(node, schema));
        break;
      default:
        result.push(...convertUnknownBlock(node, schema));
        break;
    }
  }
  return result;
}
