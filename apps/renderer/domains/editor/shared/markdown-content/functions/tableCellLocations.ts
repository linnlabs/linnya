import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import type { EditorState, Selection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';

export function isMarkdownTableCellNode(node: ProseMirrorNode): boolean {
  const role = node.type.spec.tableRole;
  return role === 'cell' || role === 'header_cell';
}

export function isResolvedPosInMarkdownTableCell($pos: ResolvedPos): boolean {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (isMarkdownTableCellNode($pos.node(depth))) return true;
  }
  return false;
}

export function isPositionInMarkdownTableCell(doc: ProseMirrorNode, pos: number): boolean {
  return isResolvedPosInMarkdownTableCell(doc.resolve(pos));
}

export function selectionTouchesMarkdownTableCell(selection: Selection): boolean {
  if (selection instanceof CellSelection) return true;
  return selection.ranges.some(range =>
    isResolvedPosInMarkdownTableCell(range.$from) || isResolvedPosInMarkdownTableCell(range.$to),
  );
}

/** 全选或跨表格选区虽然端点不在格子内，标题/代码块命令仍会改到格子里的段落。 */
export function selectionIntersectsMarkdownTableCellContent(selection: Selection): boolean {
  if (selection instanceof CellSelection) return true;
  return selection.ranges.some(range => {
    if (
      isResolvedPosInMarkdownTableCell(range.$from) ||
      isResolvedPosInMarkdownTableCell(range.$to)
    ) {
      return true;
    }
    if (range.$from.pos === range.$to.pos) return false;
    let intersects = false;
    range.$from.doc.nodesBetween(range.$from.pos, range.$to.pos, node => {
      if (intersects) return false;
      if (isMarkdownTableCellNode(node)) {
        intersects = true;
        return false;
      }
      return true;
    });
    return intersects;
  });
}

/** 输入规则只在当前光标落在格子里时拦截；行内规则不经过这里。 */
export function isInputRuleInMarkdownTableCell(
  state: Pick<EditorState, 'doc' | 'selection'>,
): boolean {
  return selectionTouchesMarkdownTableCell(state.selection);
}
