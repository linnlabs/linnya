/**
 * 数据表格：可直接编辑的行列数据（图表数据、简单数值表）。
 *
 * 坐标约定：`row = -1` 是表头行，`column = -1` 是行头列（第一列）。表头行的行头格（左上角）是固定标题，不可编辑。
 * 组件是受控的：所有改动以事件交给调用方，调用方更新 `columns` / `rows` 后表格重新渲染。
 */

export interface DataGridColumn {
  /** 稳定身份；增删列时用来保持输入框不错位。 */
  readonly id: string;
  readonly title: string;
}

export interface DataGridRow {
  readonly id: string;
  /** 行头（第一列）文字。 */
  readonly label: string;
  /** 与 `columns` 一一对应的格子文字。 */
  readonly cells: readonly string[];
}

export interface DataGridCellAddress {
  readonly row: number;
  readonly column: number;
}

/** 数据格的输入方式：`decimal` 在触屏上给数字键盘，并把格子按数字右对齐。 */
export type DataGridValueKind = 'text' | 'decimal';

export interface DataGridProps {
  /** 左上角行头列的标题，例如“类目”。 */
  readonly rowHeaderTitle: string;
  readonly columns: readonly DataGridColumn[];
  readonly rows: readonly DataGridRow[];
  /** 需要标红的格子（含表头与行头）。 */
  readonly invalidCells?: readonly DataGridCellAddress[];
  readonly valueKind?: DataGridValueKind;
  readonly canAddRow?: boolean;
  readonly canAddColumn?: boolean;
  readonly canRemoveRow?: boolean;
  readonly canRemoveColumn?: boolean;
  /** 不传时用通用文案“添加一行 / 添加一列 / 删除这一行 / 删除这一列”。 */
  readonly addRowLabel?: string;
  readonly addColumnLabel?: string;
  readonly removeRowLabel?: string;
  readonly removeColumnLabel?: string;
  /** 表格的可访问名称。 */
  readonly ariaLabel?: string;
}

/** 粘贴的一整块：按行、按格的文字。 */
export type DataGridPasteBlock = readonly (readonly string[])[];

export interface DataGridSlots {
  /** 列标题旁的附加控件（例如组合图每个系列的类型）。 */
  readonly 'column-header-extra'?: (props: { readonly column: DataGridColumn; readonly index: number }) => unknown;
}

export interface DataGridExposed {
  /** 把焦点放到某个格子并选中其中文字；越界时什么也不做。 */
  readonly focusCell: (address: DataGridCellAddress) => void;
}
