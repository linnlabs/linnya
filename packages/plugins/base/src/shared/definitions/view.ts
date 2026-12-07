import type { ProjectFieldCondition } from '@app/schemas';

export interface BaseSort {
  readonly columnId: string;
  readonly direction: 'asc' | 'desc';
}

/** 手动行序由记录持有，空排序和启用排序的视图不会保存互相矛盾的状态。 */
export type BaseViewOrder =
  | { readonly hasSort: false; readonly sorts: readonly [] }
  | { readonly hasSort: true; readonly sorts: readonly [BaseSort, ...BaseSort[]] };

export interface BaseView {
  readonly id: string;
  readonly name: string;
  readonly type: 'grid' | 'kanban' | 'gallery';
  readonly visibleColumns: readonly { readonly columnId: string; readonly width?: number }[];
  readonly filter: {
    readonly match: 'all' | 'any';
    readonly conditions: readonly ProjectFieldCondition[];
  };
  readonly order: BaseViewOrder;
  readonly group: {
    readonly columnId: string;
    readonly dateUnit?: 'day' | 'week' | 'month';
  } | null;
  /** 实际查询跳过的失效引用，仍按原字段身份说明原因。 */
  readonly invalidReferences?: readonly {
    readonly columnId: string;
    readonly label: string;
    readonly usage: 'filter' | 'sort' | 'group';
  }[];
  readonly rowHeight: 36 | 56 | 88;
}

export type BaseCommandReceipt<Result, Code extends string = string> =
  | { readonly ok: true; readonly result: Result }
  | { readonly ok: false; readonly code: Code; readonly message: string };
