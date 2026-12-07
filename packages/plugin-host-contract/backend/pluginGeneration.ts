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
  | { readonly kind: 'text'; readonly items: readonly GenerationTextItem[] }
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
  | { readonly state: 'queued' | 'running' | 'completed' }
  | { readonly state: 'failed'; readonly reason: GenerationFailure }
);
export interface GenerationProgress {
  readonly state: 'running' | 'finished' | 'stopped' | 'consecutive_failures';
  readonly items: readonly GenerationItemStatus[];
}
export type GenerationStart = { readonly status: 'started'; readonly batch: GenerationBatch }
  | { readonly status: 'user_interface_required' | 'cancelled' | 'invalid_request' };
export interface GenerationBatch {
  progress(): GenerationProgress;
  /** 等待当前轮的模型调用与插件写回都结算。 */
  settled(): Promise<void>;
  stop(): void;
  cancelItem(id: string): void;
  retry(event: unknown, failedItemIds: readonly string[]): Promise<GenerationStart>;
}
export type GenerationWriteback = (id: string, output: GenerationOutput) => void | Promise<void>;
/** 只接受本次人工生成入口的 Host 事件；插件不能代替用户确认。 */
export declare function submitPluginGeneration(event: unknown, request: PluginGenerationRequest, writeback: GenerationWriteback): Promise<GenerationStart>;
