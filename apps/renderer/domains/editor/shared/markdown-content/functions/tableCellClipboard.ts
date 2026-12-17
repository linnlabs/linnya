import type { Mark, Node as ProseMirrorNode, Schema } from '@tiptap/pm/model';
import { Fragment, Slice } from '@tiptap/pm/model';
import { isPortableMarkdownTableCellBlock } from '@linnya/markdown-document-core';
import { convertBlocksForMarkdownTableCell } from './tableCellBlockConversion';
import { isMarkdownTableCellNode } from './tableCellLocations';

function nodeContainsDisallowedTableCellBlocks(node: ProseMirrorNode): boolean {
  if (isMarkdownTableCellNode(node)) {
    let disallowed = false;
    node.forEach(child => {
      if (!isPortableMarkdownTableCellBlock(child.type.name)) disallowed = true;
    });
    if (disallowed) return true;
  }
  let found = false;
  node.forEach(child => {
    if (!found && nodeContainsDisallowedTableCellBlocks(child)) found = true;
  });
  return found;
}

export function sliceHasDisallowedTableCellBlocks(slice: Slice): boolean {
  let found = false;
  slice.content.forEach(node => {
    if (!found && nodeContainsDisallowedTableCellBlocks(node)) found = true;
  });
  return found;
}

export function sliceHasDisallowedBlocksForCellDrop(slice: Slice): boolean {
  let disallowed = false;
  slice.content.forEach(node => {
    if (!node.isInline && !isPortableMarkdownTableCellBlock(node.type.name)) disallowed = true;
  });
  return disallowed;
}

/** 片段顶层本身就是表格/行/格子时走网格粘贴；带 blockquote 等外层容器的片段仍按普通块转文字。 */
export function isMarkdownTableCellGridSlice(slice: Slice): boolean {
  if (slice.size === 0 || slice.content.childCount === 0) return false;
  const first = slice.content.firstChild;
  if (!first) return false;
  if (slice.content.childCount === 1 && first.type.spec.tableRole === 'table') return true;
  let allRowsOrCells = true;
  slice.content.forEach(node => {
    const role = node.type.spec.tableRole;
    if (role !== 'row' && role !== 'cell' && role !== 'header_cell') {
      allRowsOrCells = false;
    }
  });
  return allRowsOrCells;
}

export function sliceNeedsMarkdownTableCellConversion(slice: Slice, targetInCell: boolean): boolean {
  if (targetInCell) {
    if (isMarkdownTableCellGridSlice(slice)) return sliceHasDisallowedTableCellBlocks(slice);
    let disallowed = false;
    slice.content.forEach(node => {
      if (!node.isInline && !isPortableMarkdownTableCellBlock(node.type.name)) disallowed = true;
    });
    return disallowed;
  }
  return sliceHasDisallowedTableCellBlocks(slice);
}

function convertTableCellNode(cell: ProseMirrorNode, schema: Schema): ProseMirrorNode {
  const blocks: ProseMirrorNode[] = [];
  cell.forEach(child => blocks.push(child));
  const converted = convertBlocksForMarkdownTableCell(blocks, schema);
  if (
    converted.length === blocks.length &&
    converted.every((block, index) => block.eq(blocks[index]))
  ) {
    return cell;
  }
  return cell.copy(Fragment.fromArray(converted));
}

function convertNodeTableCells(node: ProseMirrorNode, schema: Schema): ProseMirrorNode {
  if (isMarkdownTableCellNode(node)) return convertTableCellNode(node, schema);
  if (node.isTextblock || node.childCount === 0) return node;
  let changed = false;
  const children: ProseMirrorNode[] = [];
  node.forEach(child => {
    const converted = convertNodeTableCells(child, schema);
    if (converted !== child) changed = true;
    children.push(converted);
  });
  return changed ? node.copy(Fragment.fromArray(children)) : node;
}

function capOpenDepth(fragment: Fragment, edge: 'start' | 'end', requested: number): number {
  let depth = 0;
  let node = edge === 'start' ? fragment.firstChild : fragment.lastChild;
  while (node && depth < requested && !node.isLeaf) {
    depth += 1;
    node = edge === 'start' ? node.firstChild : node.lastChild;
  }
  return depth;
}

function withConvertedContent(slice: Slice, content: Fragment): Slice {
  if (content.eq(slice.content)) return slice;
  return new Slice(
    content,
    capOpenDepth(content, 'start', slice.openStart),
    capOpenDepth(content, 'end', slice.openEnd),
  );
}

export function convertSliceTableCells(slice: Slice, schema: Schema): Slice {
  let changed = false;
  const children: ProseMirrorNode[] = [];
  slice.content.forEach(node => {
    const converted = convertNodeTableCells(node, schema);
    if (converted !== node) changed = true;
    children.push(converted);
  });
  if (!changed) return slice;
  return withConvertedContent(slice, Fragment.fromArray(children));
}

function textblockOpenDepth(fragment: Fragment, edge: 'start' | 'end'): number {
  const node = edge === 'start' ? fragment.firstChild : fragment.lastChild;
  return node?.isTextblock ? 1 : 0;
}

/**
 * 片段只是某一段里的文字时返回这段行内内容。剪贴板会带上外层的标题、列表，
 * 但用户只选了其中几个字，不该补列表符号，也不算丢了格式。
 */
export function readSingleTextblockContent(slice: Slice): Fragment | null {
  let node = slice.content.childCount === 1 ? slice.content.firstChild : null;
  for (let depth = 1; node && depth <= slice.openStart && depth <= slice.openEnd; depth += 1) {
    if (node.isTextblock) return node.textContent.includes('\n') ? null : node.content;
    node = node.childCount === 1 ? node.firstChild : null;
  }
  return null;
}

export function convertSliceForMarkdownTableCellTarget(slice: Slice, schema: Schema): Slice {
  if (isMarkdownTableCellGridSlice(slice)) return convertSliceTableCells(slice, schema);
  const converted: ProseMirrorNode[] = [];
  slice.content.forEach(node => {
    if (node.isInline) {
      converted.push(node);
      return;
    }
    converted.push(...convertBlocksForMarkdownTableCell([node], schema));
  });
  const content = Fragment.fromArray(converted);
  if (content.eq(slice.content)) return slice;
  const opensIntoTextblock =
    textblockOpenDepth(content, 'start') === 1 && textblockOpenDepth(content, 'end') === 1;
  const openDepth = opensIntoTextblock ? 1 : 0;
  return new Slice(content, openDepth, openDepth);
}

export function createPlainTextPasteSlice(
  schema: Schema,
  text: string,
  marks: readonly Mark[],
): Slice {
  const paragraphs = text.split(/(?:\r\n?|\n)+/).map(block => {
    const content = block.length > 0 ? Fragment.from(schema.text(block, marks)) : Fragment.empty;
    return schema.nodes.paragraph.create(null, content);
  });
  return new Slice(Fragment.fromArray(paragraphs), 1, 1);
}
