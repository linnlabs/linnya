import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import type { EditorState, Selection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import {
  selectionIntersectsMarkdownTableCellContent,
  selectionTouchesMarkdownTableCell,
} from './tableCellLocations';

export type MarkdownTableCellBlockShortcutTarget =
  | 'heading'
  | 'bulletList'
  | 'orderedList'
  | 'taskList'
  | 'blockquote'
  | 'codeBlock';

function findAncestorOfType(
  $pos: ResolvedPos,
  typeName: MarkdownTableCellBlockShortcutTarget,
): { readonly pos: number; readonly node: ProseMirrorNode } | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type.name === typeName) return { pos: $pos.before(depth), node };
  }
  return null;
}

function selectionEntirelyInsideBlockType(
  selection: Selection,
  typeName: MarkdownTableCellBlockShortcutTarget,
): boolean {
  if (selection instanceof CellSelection) return false;
  return selection.ranges.some(range => {
    const from = findAncestorOfType(range.$from, typeName);
    const to = findAncestorOfType(range.$to, typeName);
    return from !== null && to !== null && from.pos === to.pos;
  });
}

/**
 * 同一种命令在不同落点的影响不同：
 * - 任一端落在格子里时，只有光标已在同类旧块里（取消格式/切换标题级别）才放行；
 * - 全选到表格外时，标题和代码块会改到格子里的段落，列表和引用只包外层块。
 */
export function shouldBlockMarkdownTableCellBlockShortcut(
  state: EditorState,
  target: MarkdownTableCellBlockShortcutTarget,
): boolean {
  const { selection } = state;
  if (!selectionTouchesMarkdownTableCell(selection)) {
    return (
      (target === 'heading' || target === 'codeBlock') &&
      selectionIntersectsMarkdownTableCellContent(selection)
    );
  }
  return !selectionEntirelyInsideBlockType(selection, target);
}
