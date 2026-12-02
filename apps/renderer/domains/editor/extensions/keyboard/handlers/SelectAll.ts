import { AllSelection, TextSelection } from 'prosemirror-state';
import { CellSelection, TableMap } from '@tiptap/pm/tables';
import type { EditorState, Selection, Transaction } from 'prosemirror-state';

export interface ProgressiveSelectAllContext {
  readonly event?: KeyboardEvent;
  readonly state: EditorState;
  readonly dispatch: (tr: Transaction) => void;
  readonly selection: Selection;
}

function findEnclosingNodeDepth(selection: Selection, typeName: string): number | null {
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === typeName) {
      return depth;
    }
  }
  return null;
}

function findEnclosingCellDepth(selection: Selection): number | null {
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const nodeType = $from.node(depth).type;
    const role = nodeType.spec?.tableRole;
    if (role === 'cell' || role === 'header_cell' || nodeType.name === 'tableCell' || nodeType.name === 'tableHeader') {
      return depth;
    }
  }
  return null;
}

function selectWholeTable(state: EditorState, tableDepth: number): Selection | null {
  const tablePos = state.selection.$from.before(tableDepth);
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return null;

  const map = TableMap.get(tableNode);
  if (!map || map.map.length === 0) return null;

  const firstOffset = map.map[0];
  const lastOffset = map.map[map.map.length - 1];
  if (firstOffset === undefined || lastOffset === undefined) return null;

  return new CellSelection(state.doc.resolve(tablePos + 1 + firstOffset), state.doc.resolve(tablePos + 1 + lastOffset));
}

/**
 * 渐进式 Cmd/Ctrl+A：
 * 1) 先选满当前文本块 / 代码块 / 表格单元格内容；
 * 2) 在表格单元格内且已选满单元格时，扩选到整张表格；
 * 3) 其余情形扩选到整篇文档。
 */
export function handleProgressiveSelectAll({ event, state, dispatch, selection }: ProgressiveSelectAllContext): boolean {
  if (event) {
    event.preventDefault();
  }

  const { doc } = state;

  // 若当前处于整张表格 CellSelection，第三次按下扩选到整篇文档
  if (selection instanceof CellSelection) {
    const tableDepth = findEnclosingNodeDepth(selection, 'table');
    if (tableDepth !== null) {
      const fullTable = selectWholeTable(state, tableDepth);
      if (fullTable && selection.from === fullTable.from && selection.to === fullTable.to) {
        dispatch(state.tr.setSelection(new AllSelection(doc)));
        return true;
      }
      if (fullTable) {
        dispatch(state.tr.setSelection(fullTable));
        return true;
      }
    }
    dispatch(state.tr.setSelection(new AllSelection(doc)));
    return true;
  }

  if (selection instanceof AllSelection) {
    return true;
  }

  const { $from } = selection;
  const tableDepth = findEnclosingNodeDepth(selection, 'table');
  const cellDepth = tableDepth !== null ? findEnclosingCellDepth(selection) : null;

  // 1) 在表格单元格内部：先选满单元格内容，再选满整张表，最后整篇
  if (tableDepth !== null && cellDepth !== null) {
    const cellStart = $from.start(cellDepth);
    const cellEnd = $from.end(cellDepth);

    // 优先精准覆盖单元格内文本范围（兼容 tableCellContentBlock / paragraph）
    const innerTextRange = TextSelection.between(doc.resolve(cellStart), doc.resolve(cellEnd));
    const coversCell =
      innerTextRange.from < innerTextRange.to &&
      selection.from <= innerTextRange.from &&
      selection.to >= innerTextRange.to;

    if (!coversCell && innerTextRange.from < innerTextRange.to) {
      dispatch(state.tr.setSelection(innerTextRange));
      return true;
    }

    const fullTable = selectWholeTable(state, tableDepth);
    if (fullTable) {
      dispatch(state.tr.setSelection(fullTable));
      return true;
    }
  }

  // 2) 普通正文块 / 标题 / 列表项 / 引用 / 代码块：第一次选满当前块文本
  if ($from.sameParent(selection.$to) && $from.parent.isTextblock && $from.parent.content.size > 0) {
    const blockStart = $from.start();
    const blockEnd = $from.end();
    if (selection.from > blockStart || selection.to < blockEnd) {
      dispatch(state.tr.setSelection(TextSelection.create(doc, blockStart, blockEnd)));
      return true;
    }
  }

  // 3) 兜底：选满整篇文档
  dispatch(state.tr.setSelection(new AllSelection(doc)));
  return true;
}
