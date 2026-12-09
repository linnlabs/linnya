export interface GridSelectionWindow {
  readonly rowCount: number;
  readonly resolveRowId: (rowIndex: number) => string | null;
  readonly locateRow: (
    rowId: string,
    previousIndex: number
  ) => number | null | Promise<number | null>;
  readonly nearestDataIndex: (rowIndex: number) => number | null;
}

/** 准备期间用户仍可选格。返回的接纳动作只提交它读取的那份选区。 */
export type PrepareGridSelection = (window: GridSelectionWindow) => Promise<() => boolean>;
