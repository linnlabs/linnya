import { computed, onScopeDispose, ref } from 'vue';
import {
  openEmbeddingModelRegistration,
  readPurposeModelId,
  subscribeModelConfigurationChanges,
} from '@plugin/renderer/modelConfiguration';

/**
 * 没有可用嵌入模型时，上传区改成“添加嵌入模型”入口，而不是让文件进队列后才报错。
 *
 * 中文说明：模型选择不是响应式数据，跟着 Host 的变更通知重读；
 * 用户在设置里添加好嵌入模型后，上传区立即恢复成选择文件。
 */
export function useEmbeddingModelSetupPrompt() {
  const modelRevision = ref(0);
  const unsubscribeModelChanges = subscribeModelConfigurationChanges(() => { modelRevision.value++; });
  onScopeDispose(unsubscribeModelChanges);
  const embeddingModelMissing = computed(() => {
    void modelRevision.value;
    return readPurposeModelId('embedding') === null;
  });
  return { embeddingModelMissing, openEmbeddingModelRegistration };
}
