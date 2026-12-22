import type { ModelCatalog } from 'src/domains/model-catalog';
import type { ProviderAccountRegistry } from 'src/domains/provider-account';
import { evaluateModelRuntimeAvailability } from '../../application/model-runtime-availability';

/** 由后端发起运行时用：选定的聊天模型现在能不能用。模型配置本次没有加载成功时都不能用。 */
export function createChatModelAvailability(
  catalog: Pick<ModelCatalog, 'getModel' | 'getInferenceEndpoints' | 'hasCredential'>,
  accounts: Pick<ProviderAccountRegistry, 'hasCredential'>,
  unavailable: boolean,
): (modelId: string) => boolean {
  return modelId => {
    const model = unavailable ? undefined : catalog.getModel(modelId);
    return model !== undefined && evaluateModelRuntimeAvailability({ model, capability: 'chat', context: {
      inferenceEndpoints: catalog.getInferenceEndpoints(),
      hasModelCredential: id => catalog.hasCredential(id),
      hasProviderAccountCredential: id => accounts.hasCredential(id),
    } }).available;
  };
}
