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
  /** 行尾摘要（任务状态或标题后第一列）。 */
  readonly side?: BaseRecordDetailBacklinkSource['side'];
  /** 这张卡改过值、而这一行之后没再改过时为这张卡的改动时刻。 */
  readonly staleSince: number | null;
}

/** 被引用按“来源表 · 关系列”分组，改后未动的行排在组内前面。 */
export interface BaseRecordDetailBacklinkGroup {
  readonly key: string;
  readonly tableName: string | null;
  readonly fieldLabel: string;
  readonly items: readonly BaseRecordDetailBacklinkItem[];
  readonly staleCount: number;
  readonly staleSince: number | null;
}

export interface BaseRecordDetailNavigationState {
  readonly index: number | null;
  readonly total: number;
  readonly canPrev: boolean;
  readonly canNext: boolean;
}
