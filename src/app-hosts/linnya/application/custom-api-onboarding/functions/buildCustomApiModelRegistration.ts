import type { CustomApiModelItem } from '@app/schemas/custom-api-onboarding';
import { buildRegisteredChatModel } from '../../model-onboarding';
import type { CustomApiRuntimeBinding } from '../definitions/customApiRuntimeBinding';

/** 刷新和首次注册使用同一投影，已有连接无需重新拼装含凭据的注册命令。 */
export function buildCustomApiModelRegistration(input: {
  modelId: string;
  endpointId: string;
  providerName: string;
  baseUrl: string;
  model: CustomApiModelItem;
  binding: CustomApiRuntimeBinding;
}) {
  const { model } = input;
  return buildRegisteredChatModel({
    modelId: input.modelId,
    modelName: model.endpoint_model_id,
    displayName: model.display_name ?? model.endpoint_model_id,
    description: '用户通过自定义 API 添加的模型',
    customProviderName: input.providerName,
    endpointId: input.endpointId,
    binding: { ...input.binding, base_url: input.baseUrl },
    limits: model,
    supportsImageInput: model.supports_image_input,
    toolReplay: 'optional',
  });
}
