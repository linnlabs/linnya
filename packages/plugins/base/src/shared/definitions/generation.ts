import type {
  GenerationImageItem,
  GenerationItemStatus,
  GenerationProgress,
} from '@plugin/backend/pluginGeneration';

/** 仅在没有选择具体值时使用；已保存的形状不会随模型切换而改变。 */
export const BASE_DEFAULT_IMAGE_SHAPES = {
  size: { kind: 'size', size: '1024x1024' },
  aspect_ratio: { kind: 'aspect_ratio', aspectRatio: '1:1' },
} as const satisfies Record<GenerationImageItem['shape']['kind'], GenerationImageItem['shape']>;

export interface BaseGenerationAvailability {
  readonly textModelUnavailableReason?: string | null;
  readonly imageModelUnavailableReason?: string | null;
  /** 预检完成且图片用途可用时才有形状信息；具体选项仍由模型校验。 */
  readonly image: { readonly shape: GenerationImageItem['shape']['kind'] } | null;
}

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
  | Exclude<GenerationItemStatus, { state: 'failed' }>
  | (Extract<GenerationItemStatus, { state: 'failed' }> & { readonly message?: string })
  | {
      readonly id: string;
      readonly state: 'skipped';
      readonly reason: 'manual_value' | 'row_changed' | 'row_unavailable' | 'settings_changed';
    };
export interface BaseGenerationProgress extends Pick<GenerationProgress, 'state' | 'inFlightCount'> {
  readonly items: readonly BaseGenerationItem[];
}
/** 后端进程内原句柄的当前快照。视图只描述提交范围，切换视图仍可操作同一批次。 */
export interface BaseRecoverableGenerationBatch {
  readonly batchId: string;
  readonly columnId: string;
  readonly kind: BaseGenerationSettings['kind'];
  readonly viewId?: string;
  readonly scope: BaseGenerationScope;
  readonly progress: BaseGenerationProgress;
  readonly actions: { readonly stop: boolean; readonly resume: boolean; readonly retry: boolean };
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
  /** 正式数据源从后端找回批次；独立开发页可只提供本地生成。 */
  listRecoverable?(containerId: string): Promise<readonly BaseRecoverableGenerationBatch[]>;
  configure(
    target: BaseGenerationTarget & {
      expectedLayoutRevision: number;
      settings: BaseGenerationSettings;
    }
  ): Promise<{ revision: number }>;
  submit(
    target: BaseGenerationTarget & { viewId?: string; scope: BaseGenerationScope }
  ): Promise<BaseGenerationStart>;
  /** 使用原批次再次确认，宿主只派发手动停止前从未开始的项。 */
  resume(containerId: string, batchId: string): Promise<BaseGenerationStart>;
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
    target: BaseGenerationTarget & { viewId?: string } & (
      { offset: number; limit: number } | { rowIds: readonly string[] }
    )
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
