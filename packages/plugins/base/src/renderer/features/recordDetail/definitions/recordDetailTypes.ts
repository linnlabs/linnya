import type { BaseGridColumn } from '../../grid';

export interface BaseRecordDetailFieldEntry {
  readonly column: BaseGridColumn;
  readonly hidden: boolean;
}

export interface BaseRecordDetailBacklinkItem {
  readonly rowId: string;
  readonly fieldId: string;
  readonly fieldLabel: string;
  readonly title: string;
  readonly inSameTable: boolean;
}

export interface BaseRecordDetailNavigationState {
  readonly index: number | null;
  readonly total: number;
  readonly canPrev: boolean;
  readonly canNext: boolean;
}
