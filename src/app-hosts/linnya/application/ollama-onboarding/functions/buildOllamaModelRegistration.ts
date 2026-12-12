import type { OllamaModelRegistrationCommand } from '@app/schemas/ollama-onboarding';
import type { UserModelRegistration } from 'src/domains/model-catalog';
import {
  bindRegistrationEndpoint,
  buildRegisteredChatModel,
  type EndpointRegistration,
} from '../../model-onboarding';

export function ollamaLocalBinding(command: OllamaModelRegistrationCommand) {
  return {
    endpoint_id: command.provider_connection_definition_id,
    route_profile_id: 'openai_compatible_chat',
    base_url: `${command.service_url}/v1`,
    auth_profile: 'none',
  } as const;
}

export function buildOllamaModelRegistration(input: {
  readonly modelId: string;
  readonly endpointResourceId: string;
  readonly command: OllamaModelRegistrationCommand;
  readonly reusableEndpoint?: EndpointRegistration['reusableEndpoint'];
  readonly binding: ReturnType<typeof ollamaLocalBinding>;
}): UserModelRegistration {
  const { endpointId, endpoint } = bindRegistrationEndpoint(input);
  const { command } = input;
  return {
    model: buildRegisteredChatModel({
      modelId: input.modelId,
      modelName: command.endpoint_model_id,
      displayName: command.display_name ?? command.endpoint_model_id,
      description: '用户通过 Ollama 添加的本地模型',
      endpointId,
      binding: input.binding,
      limits: command,
      supportsImageInput: false,
      toolReplay: 'unavailable',
    }),
    endpoint,
  };
}
