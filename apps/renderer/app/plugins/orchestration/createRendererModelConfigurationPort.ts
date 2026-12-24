import { generationAvailability } from '@linnya/plugin-host-contract/renderer/generation/availability';
import { watch } from 'vue';
import { apiFetch, getApiBaseUrl } from '@shared/services/localApiClient';
import { GenerationReadinessFactsSchema, PromptKeys } from '@app/schemas';
import type {
  ModelConfigurationTarget,
  RendererModelConfigurationPort,
} from '@linnya/plugin-host-contract/renderer/modelConfiguration';
import {
  readEffectiveModelPurposeBinding,
  synchronizeModelCatalogSnapshot,
  readEffectiveAuxiliaryModelPurposeBinding,
  useModelCatalogReadModel,
  registerEmbeddingModelChangeImpactPort,
  openModelAddition,
  MODEL_SETTINGS_PAGE_IDS,
  type ModelSettingsPageId,
} from '@/domains/model-configuration';
import { useUIStore } from '@/shared/stores/ui';

/**
 * 键按 unknown 查：已发布的插件会把本函数直接绑在 @click 上，运行时收到的是鼠标事件而不是目标，
 * 认不出的参数一律当作没传。
 */
const MODEL_CONFIGURATION_PAGES: ReadonlyMap<unknown, ModelSettingsPageId> = new Map<
  ModelConfigurationTarget,
  ModelSettingsPageId
>([
  ['image_generation', MODEL_SETTINGS_PAGE_IDS.imageGeneration],
  ['knowledge_retrieval', MODEL_SETTINGS_PAGE_IDS.knowledgeRetrieval],
  ['file_recognition', MODEL_SETTINGS_PAGE_IDS.fileRecognition],
]);

/** 插件只取得有效选择与名称；Provider、连接和凭据不会进入该投影。 */
export function createRendererModelConfigurationPort(): RendererModelConfigurationPort {
  const modelName = (modelId: string): string | null => {
    const model = useModelCatalogReadModel().models.value.find(item => item.id === modelId);
    return model ? model.display_name || model.name || model.model_name || model.id : null;
  };
  return {
    async readGenerationAvailability() {
      // 冷启动时快照可能尚未到达；后台同步也能读到最新设置，且不改变设置页的错误提示。
      try {
        await synchronizeModelCatalogSnapshot();
        const text = readEffectiveModelPurposeBinding('primary');
        const image = readEffectiveModelPurposeBinding('image_generation');
        const query = new URLSearchParams();
        if (text) query.set('text', text);
        if (image) query.set('image', image);
        const response = await apiFetch(`${await getApiBaseUrl()}/api/v1/models/generation-availability?${query}`);
        if (!response.ok) return generationAvailability(null);
        return generationAvailability(GenerationReadinessFactsSchema.parse(await response.json()));
      } catch { return generationAvailability(null); }
    },
    readPurposeModelId: readEffectiveModelPurposeBinding,
    readAuxiliaryModelId: () => readEffectiveAuxiliaryModelPurposeBinding(PromptKeys.KNOWLEDGE_GRAPH_EXTRACTION),
    readModelDisplayName: modelName,
    subscribeChanges(listener) {
      return watch(() => [
        readEffectiveModelPurposeBinding('primary'),
        readEffectiveModelPurposeBinding('image_generation'),
        readEffectiveModelPurposeBinding('embedding'),
        readEffectiveModelPurposeBinding('rerank'),
        readEffectiveModelPurposeBinding('pdf_ocr'),
        readEffectiveModelPurposeBinding('image_vision'),
        readEffectiveAuxiliaryModelPurposeBinding(PromptKeys.KNOWLEDGE_GRAPH_EXTRACTION),
        useModelCatalogReadModel().models.value.map(model => [model.id, model.display_name, model.name, model.model_name]),
      ], listener, { deep: true });
    },
    openModelConfiguration: target => useUIStore().openSettingsModal(
      MODEL_CONFIGURATION_PAGES.get(target) ?? MODEL_SETTINGS_PAGE_IDS.chatModels,
    ),
    openEmbeddingModelRegistration: () => openModelAddition('embedding'),
    registerEmbeddingImpact: port => registerEmbeddingModelChangeImpactPort({
      findImpactedKnowledgeBases: modelId => port.findImpactedIndexes(modelId),
      findKnowledgeBasesUsingModel: modelId => port.findIndexesUsingModel(modelId),
    }),
  };
}
