import type {
  GenerationImageItem,
  GenerationItemStatus,
  GenerationProgress,
} from '@plugin/backend/pluginGeneration';

/** 输入按稳定字段 ID 排列；模板中的 {{1}}、{{2}} 引用这个顺序，列改名不改变含义。 */
export type BaseGenerationSettings = {
  readonly template: string;
  readonly inputColumnIds: readonly string[];
} & (
  | { readonly kind: 'text' }
  | {
      readonly kind: 'image';
      readonly shape: GenerationImageItem['shape'];
      readonly count: number;
      readonly referenceColumnId?: string;
      /** 参考列是关系时，指定目标记录上保存图片的字段。 */
      readonly referenceFieldId?: string;
    }
);
export type BaseGenerationScope =
  | { readonly kind: 'sample'; readonly limit?: number }
  | { readonly kind: 'regenerateCell'; readonly rowId: string }
  | { readonly kind: 'selected'; readonly rowIds: readonly string[] }
  | { readonly kind: 'all' | 'empty' | 'stale' };
export type BaseGenerationItem =
  | GenerationItemStatus
  | {
      readonly id: string;
      readonly state: 'skipped';
      readonly reason: 'manual_value' | 'row_changed' | 'row_unavailable' | 'settings_changed';
    };
export interface BaseGenerationProgress {
  readonly state: GenerationProgress['state'];
  readonly items: readonly BaseGenerationItem[];
}
export type BaseGenerationStart =
  | { readonly status: 'started'; readonly batchId: string }
  | { readonly status: 'nothing_to_generate'; readonly items: readonly BaseGenerationItem[] }
  | { readonly status: 'cancelled' | 'invalid_request' | 'user_interface_required' };
export interface BaseGenerationTarget {
  readonly containerId: string;
  readonly columnId: string;
}
export interface BaseGenerationOperations {
  configure(
    target: BaseGenerationTarget & {
      expectedLayoutRevision: number;
      settings: BaseGenerationSettings;
    }
  ): Promise<{ revision: number }>;
  submit(
    target: BaseGenerationTarget & { viewId?: string; scope: BaseGenerationScope }
  ): Promise<BaseGenerationStart>;
  retry(
    containerId: string,
    batchId: string,
    rowIds: readonly string[]
  ): Promise<BaseGenerationStart>;
  progress(containerId: string, batchId: string): Promise<BaseGenerationProgress>;
  stop(containerId: string, batchId: string): Promise<void>;
  cancelItem(containerId: string, batchId: string, rowId: string): Promise<void>;
  release(containerId: string, batchId: string): Promise<void>;
  stale(
    target: BaseGenerationTarget & { viewId?: string; offset: number; limit: number }
  ): Promise<BaseStalePage>;
}
/** 分页按当前视图的行号推进；只返回依据或指令已变的生成值。 */
export interface BaseStalePage {
  readonly rows: readonly {
    readonly rowId: string;
    readonly inputsChanged: boolean;
    readonly settingsChanged: boolean;
  }[];
  readonly nextOffset: number | null;
}
