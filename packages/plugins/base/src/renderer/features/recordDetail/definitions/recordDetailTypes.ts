import type { BaseRowBacklink, BaseRowHistory, BaseWindowRow } from '@plugin/base/shared';
import type { BaseGridColumn, BaseGridTaskNoteEntry } from '../../grid';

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

/** 一项附属内容的读取结果。读取失败不影响记录本身，原因留给对应分区显示。 */
export type RecordCompanionRead<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: unknown };

/**
 * 跟着记录走的附属内容：和记录一起读、同一帧换上。
 * 各分区自己在切行时清空再读，会先空一帧、再露出上一条的内容。数据源不支持的项为 null。
 */
export interface BaseRecordDetailCompanions {
  readonly history: RecordCompanionRead<BaseRowHistory> | null;
  readonly backlinks: RecordCompanionRead<readonly BaseRowBacklink[]> | null;
  readonly taskNotes: RecordCompanionRead<readonly BaseGridTaskNoteEntry[]> | null;
}

export interface BaseRecordDetailLoadResult {
  readonly rowId: string;
  readonly row: BaseWindowRow | null;
  readonly nav: BaseRecordDetailNavigationState;
  readonly notFound: boolean;
  readonly companions: BaseRecordDetailCompanions;
}

/** 面板正在显示的那次读取：属于哪条记录、当时的版本，以及随它一起读到的附属内容。 */
export interface BaseRecordDetailSnapshot {
  readonly containerId: string;
  readonly rowId: string;
  readonly version: number;
  readonly companions: BaseRecordDetailCompanions;
}

/**
 * 打开详情前预读的结果（或超过慢读阈值后移交给面板的在途读取）。
 * token 用于确保同一份预读快照只被消费一次，后续刷新仍走实时查询。
 */
export type BaseRecordDetailPreload =
  | {
      readonly kind: 'pending';
      readonly token: number;
      readonly rowId: string;
      readonly promise: Promise<BaseRecordDetailLoadResult | null>;
    }
  | {
      readonly kind: 'loaded';
      readonly token: number;
      readonly rowId: string;
      readonly result: BaseRecordDetailLoadResult;
    }
  | {
      readonly kind: 'error';
      readonly token: number;
      readonly rowId: string;
      readonly error: unknown;
    };
