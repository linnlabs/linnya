import type { BaseGridColumn } from './gridTypes';

/** 当前打开的列头菜单：锚在哪个表头、对应哪一列。 */
export interface GridOpenColumnMenu {
  readonly kind: 'column';
  readonly column: BaseGridColumn;
  readonly columnIndex: number;
  readonly isTitleColumn: boolean;
  readonly anchorEl: HTMLElement;
}

/** 没接入表格撤销历史时，列操作成功后保留的一次“撤回”入口。 */
export interface GridColumnPendingUndo {
  readonly changeId: string;
  readonly columnLabel: string;
}

export interface GridColumnMenuNotice {
  readonly isError: boolean;
  readonly text: string;
}

