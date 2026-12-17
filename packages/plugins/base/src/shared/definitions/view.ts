import type { ProjectFieldCondition } from '@app/schemas';
import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';

/** 自然日按本地时区，周一起算。天数仅用于滚动范围。 */
export type BaseRelativeDateCondition = { readonly fieldId: string } & (
  | { readonly period: 'today' | 'this_week' | 'this_month' | 'overdue' }
  | { readonly period: 'next_days' | 'past_days'; readonly days: number }
);

/** 新视图直接使用记录条件树；旧格式只在读取历史配置与接收旧调用时解释。 */
interface BaseConditionGroup {
  readonly kind: 'all' | 'any';
  /** 与同组 terms 使用同一种布尔运算，执行查询时才展开日期边界。 */
  readonly relativeDates?: readonly BaseRelativeDateCondition[];
  readonly terms: readonly SemanticRecordCondition[];
}
export interface BaseFilter {
  readonly kind: 'all' | 'any';
  /** 与同组 terms 使用同一种布尔运算，执行查询时才展开日期边界。 */
  readonly relativeDates?: readonly BaseRelativeDateCondition[];
  readonly terms: readonly (SemanticRecordCondition | BaseConditionGroup)[];
}
export interface BaseLegacyFilter {
  readonly match: 'all' | 'any';
  readonly conditions: readonly ProjectFieldCondition[];
}

export interface BaseSort {
  readonly columnId: string;
  readonly direction: 'asc' | 'desc';
}

/** 手动行序由记录持有，空排序和启用排序的视图不会保存互相矛盾的状态。 */
export type BaseViewOrder =
  | { readonly hasSort: false; readonly sorts: readonly [] }
  | { readonly hasSort: true; readonly sorts: readonly [BaseSort, ...BaseSort[]] };

export const BASE_ROW_HEIGHTS = [36, 56, 88, 128] as const;

/** asc、desc 按值正序、倒序（选项类按选项顺序），count 按记录数从多到少；空值始终在最后。 */
export const BASE_GROUP_ORDERS = ['asc', 'desc', 'count'] as const;
export type BaseGroupOrder = (typeof BASE_GROUP_ORDERS)[number];

export const BASE_STATISTICS = ['filled', 'unfilled', 'sum', 'average', 'min', 'max'] as const;
export type BaseStatistic = (typeof BASE_STATISTICS)[number];
export interface BaseView {
  readonly statistics?: Readonly<Record<string, BaseStatistic>>;
  readonly collapsedGroupKeys?: readonly string[];
  /** 隐藏时保留完整的列位置与宽度，使重开后仍能放回原位。 */
  readonly columnSlots?: readonly { readonly columnId: string; readonly width?: number }[];
  readonly id: string;
  readonly name: string;
  readonly type: 'grid' | 'kanban' | 'gallery';
  /** 省略时取第一个图片列，null 表示用户明确关闭封面。 */
  readonly coverColumnId?: string | null;
  readonly visibleColumns: readonly { readonly columnId: string; readonly width?: number }[];
  readonly filter: BaseFilter | BaseLegacyFilter;
  readonly order: BaseViewOrder;
  readonly group: {
    readonly columnId: string;
    readonly dateUnit?: 'day' | 'week' | 'month';
    /** 组的先后；省略时为 asc。 */
    readonly order?: BaseGroupOrder;
  } | null;
  /** 实际查询跳过的失效引用，仍按原字段身份说明原因。 */
  readonly invalidReferences?: readonly {
    readonly columnId: string;
    readonly label: string;
    readonly usage: 'filter' | 'sort' | 'group';
  }[];
  /** 视图只保存查找词，命中序号和当前选择随窗口重新计算。 */
  readonly findText?: string;
  readonly rowHeight: (typeof BASE_ROW_HEIGHTS)[number];
  /** 固定当前可见列的前缀；省略时只固定首列。 */
  readonly frozenColumnCount?: number;
}

/** 唯一值冲突时占用该值的记录，界面据此写本地化说明，不解析后端面向命令行的原文。 */
export interface BaseUniqueConflict {
  readonly rowId: string;
  readonly title: string | null;
}
export type BaseCommandReceipt<Result, Code extends string = string> =
  | { readonly ok: true; readonly result: Result }
  | {
      readonly ok: false;
      readonly code: Code;
      readonly message: string;
      readonly conflict?: BaseUniqueConflict;
      readonly claimedCount?: number;
      readonly duplicates?: {
        readonly fieldId: string;
        readonly count: number;
        readonly samples: readonly {
          readonly value: string;
          readonly rowId: string;
          readonly conflictId: string;
        }[];
      };
    };
