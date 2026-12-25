import { computed, type ComputedRef } from 'vue';
import type { SettingsMessageResolver } from '@/domains/settings/public';
import { useNotificationStore } from '@/app/notification';
import { useModelCatalogReadModel } from '../features/model-catalog';
import {
  buildPurposeModelSelectOptions,
  useModelPickerReadModel,
  type ConversationModelSelectOption,
} from '../features/model-picker';
import {
  modelSupportsBindingSlot,
  setModelPurposeBinding,
  useModelPurposeBindings,
  type ModelBindingSlot,
  type ModelPurposeBindingsReadModel,
} from '../features/purpose-model-bindings';
import { confirmEmbeddingModelSelection } from './confirmEmbeddingRouteEdit';

export interface ModelSlotSelection {
  readonly value: ComputedRef<string | null>;
  readonly options: ComputedRef<ConversationModelSelectOption[]>;
  select(modelId: string | null): Promise<void>;
}

function effectiveModelId(
  bindings: ModelPurposeBindingsReadModel,
  slot: ModelBindingSlot
): string | null {
  switch (slot) {
    case 'primary':
      return bindings.effectivePrimaryModelId.value;
    case 'embedding':
      return bindings.effectiveEmbeddingModelId.value;
    case 'rerank':
      return bindings.effectiveRerankModelId.value;
    case 'pdf_ocr':
      return bindings.effectivePdfOcrModelId.value;
    case 'image_vision':
      return bindings.effectiveImageVisionModelId.value;
    case 'image_generation':
      return bindings.effectiveImageGenerationModelId.value;
    case 'transcription':
      return bindings.effectiveTranscriptionModelId.value;
  }
}

/** 一个“使用的模型”选择框：可选项、当前生效值与写入，各设置页共用。 */
export function useModelSlotSelection(
  slot: ModelBindingSlot,
  settingsMessage: SettingsMessageResolver
): ModelSlotSelection {
  const catalog = useModelCatalogReadModel();
  const picker = useModelPickerReadModel();
  const bindings = useModelPurposeBindings();
  const notifications = useNotificationStore();
  const value = computed(() => effectiveModelId(bindings, slot));

  const options = computed(() => {
    const supported = new Set(
      catalog.models.value
        .filter(model => modelSupportsBindingSlot(model, slot))
        .map(model => model.id)
    );
    return buildPurposeModelSelectOptions({
      snapshot: picker.snapshot.value,
      accepts: model => supported.has(model.model_config_id),
      labels: {
        providerGroup: settingsMessage('settings.modelGroups.provider'),
        customGroup: settingsMessage('settings.modelGroups.custom'),
        unavailable: settingsMessage('settings.modelPicker.runtimeUnavailable'),
      },
    });
  });

  async function select(modelId: string | null): Promise<void> {
    if (slot === 'embedding' && modelId && modelId !== value.value) {
      try {
        // 已建索引的知识库依赖原来的嵌入模型，换模型前必须让用户知道要重建哪些。
        if (!(await confirmEmbeddingModelSelection(modelId, settingsMessage))) return;
      } catch (error: unknown) {
        console.error('[ModelConfiguration] 切换知识库嵌入模型前检查失败:', error);
        notifications.show(settingsMessage('settings.modelConfig.error.updateFailed'), 'error');
        return;
      }
    }
    setModelPurposeBinding(slot, modelId);
  }

  return { value, options, select };
}
