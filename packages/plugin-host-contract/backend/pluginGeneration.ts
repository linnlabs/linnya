/** 项 ID 由插件选定，Host 不解释它引用的业务对象。 */
export interface GenerationTextItem {
  readonly id: string;
  readonly prompt: string;
}
export interface GenerationImageItem extends GenerationTextItem {
  readonly shape: { readonly kind: 'size'; readonly size: string } | { readonly kind: 'aspect_ratio'; readonly aspectRatio: string };
  readonly count: number;
  readonly referenceAssetIds?: readonly string[];
}
export type PluginGenerationRequest = {
  readonly projectId: string;
  readonly maxConcurrency: number;
} & (
  | {
      readonly kind: 'text';
      /** 整批共用、由插件写的固定说明；用户写的要求放在每项的 prompt 里，两者不混。 */
      readonly instructions?: string;
      readonly items: readonly GenerationTextItem[];
    }
  | { readonly kind: 'image'; readonly items: readonly GenerationImageItem[] }
);
/** 本项实际调用的 Host 模型 ID 随产物保存，重试写回时仍可识别原来源。 */
export type GenerationOutput = { readonly modelId: string } & (
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'image'; readonly assetIds: readonly string[] }
);
export type GenerationFailure = 'text_generation.model_not_configured' | 'image_generation.model_not_configured'
  | 'image_shape_mismatch' | 'cancelled' | 'network' | 'provider_rejected' | 'invalid_response' | 'writeback_failed';
export type GenerationItemStatus = { readonly id: string } & (
  | { readonly state: 'queued' | 'running' | 'completed' | 'not_started' }
  | { readonly state: 'failed'; readonly reason: GenerationFailure }
);
export interface GenerationProgress {
  readonly state: 'running' | 'stopping' | 'finished' | 'stopped' | 'consecutive_failures';
  /** 已派发且仍在等待模型或写回的项数。 */
  readonly inFlightCount: number;
  readonly items: readonly GenerationItemStatus[];
}
export type GenerationStart = { readonly status: 'started'; readonly batch: GenerationBatch }
  | { readonly status: 'user_interface_required' | 'cancelled' | 'invalid_request' };
export interface GenerationBatch {
  progress(): GenerationProgress;
  /** 等待当前轮的模型调用与插件写回都结算。 */
  settled(): Promise<void>;
  /** 用户停止派发，在途结果继续结算。 */
  stop(): void;
  /** 生命周期结束时立即取消排队和在途请求，已经开始的写回仍须等待。 */
  abort(): void;
  /** 用新的界面事件确认，只继续手动停止时从未派发的项。 */
  resume(event: unknown): Promise<GenerationStart>;
  cancelItem(id: string): void;
  retry(event: unknown, failedItemIds: readonly string[]): Promise<GenerationStart>;
}
export type GenerationWriteback = (id: string, output: GenerationOutput) => void | Promise<void>;
/** 只接受本次人工生成入口的 Host 事件；插件不能代替用户确认。 */
export declare function submitPluginGeneration(event: unknown, request: PluginGenerationRequest, writeback: GenerationWriteback): Promise<GenerationStart>;
