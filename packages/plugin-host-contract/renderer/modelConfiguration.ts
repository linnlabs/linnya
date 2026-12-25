/** 用途身份只有这一份声明；Host 设置与插件只读视图共用。 */
export type ModelBindingSlot =
  | 'primary'
  | 'embedding'
  | 'rerank'
  | 'pdf_ocr'
  | 'image_vision'
  | 'image_generation'
  | 'transcription';

export type PluginModelPurpose = Extract<ModelBindingSlot, 'embedding' | 'rerank' | 'pdf_ocr' | 'image_vision'>;
export type PluginAuxiliaryModelPurpose = 'graph_extraction';

export interface EmbeddingIndexChangeImpact {
  readonly id: string;
  readonly name: string;
  readonly documentCount: number;
}
export interface EmbeddingIndexChangeImpactPort {
  findImpactedIndexes(nextModelId: string): Promise<readonly EmbeddingIndexChangeImpact[]>;
  findIndexesUsingModel(modelId: string): Promise<readonly EmbeddingIndexChangeImpact[]>;
}

export type GenerationReadiness =
  | { readonly available: true }
  | { readonly available: false; readonly reason: 'text_generation.model_not_configured' | 'image_generation.model_not_configured' | 'generation.catalog_unavailable' | 'capability_missing' | 'route_missing' | 'credential_missing'; readonly messageKey: string };
export interface GenerationAvailability {
  readonly text: GenerationReadiness;
  readonly image: Extract<GenerationReadiness, { available: false }>
    | { readonly available: true; readonly shape: 'size' | 'aspect_ratio' };
}
export declare function readGenerationAvailability(): Promise<GenerationAvailability>;

/** 打开模型设置时直达的页面；不传时打开“对话模型”。 */
export type ModelConfigurationTarget = 'image_generation' | 'knowledge_retrieval' | 'file_recognition';

export interface RendererModelConfigurationPort {
  readGenerationAvailability(): Promise<GenerationAvailability>;
  readPurposeModelId(purpose: PluginModelPurpose): string | null;
  readAuxiliaryModelId(purpose: PluginAuxiliaryModelPurpose): string | null;
  readModelDisplayName(modelId: string): string | null;
  subscribeChanges(listener: () => void): () => void;
  openModelConfiguration(target?: ModelConfigurationTarget): void;
  /** 打开“知识库检索”并直达嵌入模型的添加表单；用于缺少嵌入模型时的引导。 */
  openEmbeddingModelRegistration(): void;
  registerEmbeddingImpact(port: EmbeddingIndexChangeImpactPort): () => void;
}

export declare function readPurposeModelId(purpose: PluginModelPurpose): string | null;
export declare function readAuxiliaryModelId(purpose: PluginAuxiliaryModelPurpose): string | null;
export declare function readModelDisplayName(modelId: string): string | null;
export declare function subscribeModelConfigurationChanges(listener: () => void): () => void;
export declare function openModelConfiguration(target?: ModelConfigurationTarget): void;
export declare function openEmbeddingModelRegistration(): void;
export declare function registerEmbeddingIndexChangeImpactPort(port: EmbeddingIndexChangeImpactPort): () => void;
