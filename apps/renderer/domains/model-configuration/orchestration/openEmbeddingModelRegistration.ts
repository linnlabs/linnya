import { useUIStore } from '@/shared/stores/ui';
import { requestCustomCapabilityModelRegistration } from '../features/custom-model-registration';

/**
 * 缺少嵌入模型时（例如知识库上传）直接打开“添加模型 › 自定义 API › 嵌入模型”。
 *
 * 中文说明：正式 Provider 目录目前只收语言模型，嵌入模型只能经自定义 API 接入，
 * 所以直达该表单；以后目录收录嵌入模型时，这里要改成先让用户选来源。
 */
export function openEmbeddingModelRegistration(): void {
  requestCustomCapabilityModelRegistration('embedding');
  useUIStore().openSettingsModal('model');
}
