import type { JsonValue } from '@app/schemas';
import type { BaseCommandReceipt, BaseSort, BaseView } from './view';

export interface BaseRowQuery {
  readonly containerId: string;
  /** 省略时读取整个容器。计数、定位和游标翻页共用同一组视图条件。 */
  readonly filter?: BaseView['filter'];
  /** 空数组按记录的手动顺序；显式排序值相同时按稳定记录身份排序。 */
  readonly sorts: readonly BaseSort[];
}

export interface BaseWindowRow {
  readonly rowId: string;
  readonly version: number;
  /** 未请求的列没有键，请求到的空值是 null。 */
  readonly cells: Readonly<Partial<Record<string, JsonValue>>>;
}

export interface BaseRowWindowRequest extends BaseRowQuery {
  readonly columnIds: readonly string[];
  readonly window:
    | { readonly kind: 'range'; readonly start: number; readonly limit: number }
    | { readonly kind: 'cursor'; readonly after: string; readonly limit: number };
}

export interface BaseRowWindow {
  readonly start: number;
  readonly rows: readonly BaseWindowRow[];
  /** 只对产生它的查询有效；数据变更后重取窗口。末页为 null。 */
  readonly nextCursor: string | null;
}

export interface BaseCellWrite {
  readonly containerId: string;
  readonly rowId: string;
  readonly columnId: string;
  readonly expectedVersion: number;
  readonly value: JsonValue;
}
export type BaseCellWriteReceipt = BaseCommandReceipt<
  { readonly rowId: string; readonly columnId: string; readonly version: number },
  'not_found' | 'version_conflict' | 'invalid_value'
>;

export interface BaseRowChange {
  readonly containerId: string;
  readonly rowId: string;
  readonly version: number;
}

/** 行号从零起算。定位和窗口使用同一个排序；通知使已缓存的旧窗口失效。 */
export interface BaseRowWindowSource {
  readWindow(request: BaseRowWindowRequest): Promise<BaseRowWindow>;
  count(query: BaseRowQuery): Promise<number>;
  locate(query: BaseRowQuery, rowId: string): Promise<number | null>;
  subscribe(containerId: string, listener: (change: BaseRowChange) => void): () => void;
  writeCell(request: BaseCellWrite): Promise<BaseCellWriteReceipt>;
}
