import { reactive, onScopeDispose } from 'vue';
import {
  openModelConfiguration,
  subscribeModelConfigurationChanges,
} from '@plugin/renderer/modelConfiguration';
import type { BaseGenerationOperations } from '../../../shared/definitions/generation';

export function useGenerationModels(operations: BaseGenerationOperations) {
  const availability = reactive({
    textModelUnavailableReason: '',
    imageModelUnavailableReason: '',
  });
  let unsubscribe: (() => void) | undefined;
  function clear() {
    availability.textModelUnavailableReason = '';
    availability.imageModelUnavailableReason = '';
    unsubscribe?.();
    unsubscribe = undefined;
  }
  onScopeDispose(clear);
  return {
    availability,
    openSettings() {
      clear();
      openModelConfiguration();
    },
    operations: {
      ...operations,
      async progress(containerId, batchId) {
        const progress = await operations.progress(containerId, batchId);
        // 主模型和图片用途尚无预检合同，只把宿主实际返回的缺配原因交给弹窗。
        for (const item of progress.items) {
          if (item.state !== 'failed') continue;
          if (item.reason === 'text_generation.model_not_configured')
            availability.textModelUnavailableReason = item.reason;
          if (item.reason === 'image_generation.model_not_configured')
            availability.imageModelUnavailableReason = item.reason;
        }
        if (
          (availability.textModelUnavailableReason || availability.imageModelUnavailableReason) &&
          !unsubscribe
        )
          unsubscribe = subscribeModelConfigurationChanges(clear);
        return progress;
      },
    } satisfies BaseGenerationOperations,
  };
}
