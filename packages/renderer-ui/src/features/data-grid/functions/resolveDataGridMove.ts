import type { DataGridCellAddress } from '../definitions/dataGrid';

export interface DataGridMoveInput {
  readonly key: string;
  readonly shiftKey: boolean;
  /** 同时按着 Cmd / Ctrl / Alt：这类组合键（如 Cmd+Enter 保存）留给宿主。 */
  readonly withCommandModifier: boolean;
  readonly from: DataGridCellAddress;
  readonly rowCount: number;
  readonly columnCount: number;
  /** 光标是否在输入框文字的最前 / 最后（且没有选中文字）。左右键只在边界处跨格，否则留给输入框移动光标。 */
  readonly caretAtStart: boolean;
  readonly caretAtEnd: boolean;
}

/**
 * 按键对应的目标格；返回 null 表示这个键交给输入框自己处理。
 *
 * 规则与表格软件一致：Enter 向下、Shift+Enter 向上；上下键换行；左右键只在光标到头时跨到相邻格。
 * 表头行（row = -1）与行头列（column = -1）也在移动范围内，左上角格不可编辑，移动时跳过。
 */
export function resolveDataGridMove(input: DataGridMoveInput): DataGridCellAddress | null {
  const { from } = input;
  if (input.withCommandModifier) return null;
  let target: DataGridCellAddress | null = null;
  if (input.key === 'Enter') target = { row: from.row + (input.shiftKey ? -1 : 1), column: from.column };
  else if (input.key === 'ArrowDown') target = { row: from.row + 1, column: from.column };
  else if (input.key === 'ArrowUp') target = { row: from.row - 1, column: from.column };
  else if (input.key === 'ArrowLeft' && input.caretAtStart) target = { row: from.row, column: from.column - 1 };
  else if (input.key === 'ArrowRight' && input.caretAtEnd) target = { row: from.row, column: from.column + 1 };
  if (target === null) return null;

  const inRange = target.row >= -1 && target.row < input.rowCount
    && target.column >= -1 && target.column < input.columnCount;
  const isCorner = target.row === -1 && target.column === -1;
  return inRange && !isCorner ? target : null;
}
