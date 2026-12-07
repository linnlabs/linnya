import type { BaseRowBacklink } from '@plugin/base/shared';
import type { BaseGridColumn } from '../../grid';

export interface BaseRecordDetailFieldEntry {
  readonly column: BaseGridColumn;
  readonly hidden: boolean;
}

export type BaseRecordDetailBacklinkSource = NonNullable<BaseRowBacklink['source']>;

export interface BaseRecordDetailBacklinkItem {
  readonly rowId: string;
  readonly fieldId: string;
  readonly fieldLabel: string;
  readonly title: string;
  readonly inSameTable: boolean;
  readonly navigable: boolean;
  readonly tableName?: string;
  readonly source?: BaseRecordDetailBacklinkSource;
}

export interface BaseRecordDetailNavigationState {
  readonly index: number | null;
  readonly total: number;
  readonly canPrev: boolean;
  readonly canNext: boolean;
}
