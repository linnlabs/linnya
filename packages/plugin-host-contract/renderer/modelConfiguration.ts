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

export interface RendererModelConfigurationPort {
  readGenerationAvailability(): Promise<GenerationAvailability>;
  readPurposeModelId(purpose: PluginModelPurpose): string | null;
  readAuxiliaryModelId(purpose: PluginAuxiliaryModelPurpose): string | null;
  readModelDisplayName(modelId: string): string | null;
  subscribeChanges(listener: () => void): () => void;
  openModelConfiguration(): void;
  /** 打开“添加模型”并直达嵌入模型表单；用于缺少嵌入模型时的引导。 */
  openEmbeddingModelRegistration(): void;
  registerEmbeddingImpact(port: EmbeddingIndexChangeImpactPort): () => void;
}

export declare function readPurposeModelId(purpose: PluginModelPurpose): string | null;
export declare function readAuxiliaryModelId(purpose: PluginAuxiliaryModelPurpose): string | null;
export declare function readModelDisplayName(modelId: string): string | null;
export declare function subscribeModelConfigurationChanges(listener: () => void): () => void;
export declare function openModelConfiguration(): void;
export declare function openEmbeddingModelRegistration(): void;
export declare function registerEmbeddingIndexChangeImpactPort(port: EmbeddingIndexChangeImpactPort): () => void;
