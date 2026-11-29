import type { DirectProviderModelRegistrationCommand } from '@app/schemas/provider-onboarding';
import { describe, expect, it, vi } from 'vitest';

import type { ProviderConnectionDefinition, ProviderDefinition } from '@linnya/provider-catalog';

import { createModelPickerUseCase } from './createModelPickerUseCase';

const openAiConnection: ProviderConnectionDefinition = {
  id: 'openai-api',
  display_name: 'OpenAI API',
  kind: 'direct',
  release_status: 'stable',
  setup_fields: [{ id: 'api_key', kind: 'secret', required: true, label: 'API Key' }],
  model_discovery: 'bundled',
  models: [
    {
      id: 'gpt-existing',
      display_name: 'GPT Existing',
      release_status: 'active',
      context_window_tokens: 256_000,
      max_input_tokens: 239_616,
      max_output_tokens: 16_384,
      capabilities: { image_input: true, tool_call: true, reasoning: true },
    },
    {
      id: 'gpt-new',
      display_name: 'GPT New',
      release_status: 'active',
      context_window_tokens: 256_000,
      max_input_tokens: 239_616,
      max_output_tokens: 16_384,
      capabilities: { image_input: true, tool_call: true, reasoning: true },
    },
  ],
};
const openai: ProviderDefinition = {
  id: 'openai',
  display_name: 'OpenAI',
  connections: [openAiConnection],
};

describe('createModelPickerUseCase', () => {
  it('激活正式 Provider 目录模型时复用 onboarding 且不再次提交 API Key', async () => {
    const commands: DirectProviderModelRegistrationCommand[] = [];
    const registerDirectProviderModel = vi.fn(async command => {
      commands.push(command);
      return {
        model_id: 'model-gpt-new',
        provider_definition_id: 'openai',
        provider_connection_definition_id: 'openai-api',
        provider_model_id: 'gpt-new',
      };
    });
    const useCase = createModelPickerUseCase({
      discoveredModels: { read: () => undefined, readAvailable: () => undefined },
      providerModelRefresh: { supports: () => false, refresh: vi.fn() },
      providerCatalog: {
        list: () => [openai],
        getConnection: id =>
          id === openAiConnection.id
            ? { provider: openai, connection: openAiConnection }
            : undefined,
      },
      providerConfigurations: {
        list: () => [
          {
            id: 'configured-openai',
            provider_definition_id: 'openai',
            provider_connection_definition_id: 'openai-api',
            models: [{ provider_model_id: 'gpt-existing', model_config_id: 'model-gpt-existing' }],
          },
        ],
        getByModelConfigId: () => undefined,
      },
      modelCatalog: {
        getModels: () => [],
        getUnadmittedUserModels: () => [],
        getModel: () => undefined,
        getInferenceEndpoints: () => [],
        getCustomApiGroups: () => [],
        hasCredential: () => false,
        getCredentialStatus: () => 'missing',
      },
      preferences: {
        read: () => ({ provider_preferences: [], model_preferences: [] }),
        setProviderVisibility: vi.fn(),
        setModelVisibility: vi.fn(),
      },
      providerAccounts: {
        list: () => [],
        hasCredential: () => false,
        getCredentialStatus: () => 'missing',
      },
      providerModelActivation: { registerDirectProviderModel },
      providerModelRepair: { repairUnadmittedProviderModels: vi.fn() },
    });

    await useCase.activateProviderModel('configured-openai', 'gpt-new');

    expect(commands).toEqual([
      { provider_connection_definition_id: 'openai-api', provider_model_id: 'gpt-new' },
    ]);
  });

  it('Provider 的生图模型作为“图片生成”候选列出，启用时走同一注册入口，且不混进对话候选', async () => {
    const connection: ProviderConnectionDefinition = {
      ...openAiConnection,
      image_models: [{ id: 'gpt-image-x', display_name: 'GPT Image X', release_status: 'active' }],
    };
    const provider: ProviderDefinition = { ...openai, connections: [connection] };
    const registerDirectProviderModel = vi.fn(async (command: DirectProviderModelRegistrationCommand) => ({
      model_id: 'model-image',
      provider_definition_id: 'openai',
      provider_connection_definition_id: 'openai-api',
      provider_model_id: command.provider_model_id,
    }));
    const useCase = createModelPickerUseCase({
      discoveredModels: { read: () => undefined, readAvailable: () => undefined },
      providerModelRefresh: { supports: () => false, refresh: vi.fn() },
      providerCatalog: {
        list: () => [provider],
        getConnection: id => (id === connection.id ? { provider, connection } : undefined),
      },
      providerConfigurations: {
        list: () => [
          {
            id: 'configured-openai',
            provider_definition_id: 'openai',
            provider_connection_definition_id: 'openai-api',
            models: [{ provider_model_id: 'gpt-existing', model_config_id: 'model-gpt-existing' }],
          },
        ],
        getByModelConfigId: () => undefined,
      },
      modelCatalog: {
        getModels: () => [],
        getUnadmittedUserModels: () => [],
        getModel: () => undefined,
        getInferenceEndpoints: () => [],
        getCustomApiGroups: () => [],
        hasCredential: () => false,
        getCredentialStatus: () => 'missing',
      },
      preferences: {
        read: () => ({ provider_preferences: [], model_preferences: [] }),
        setProviderVisibility: vi.fn(),
        setModelVisibility: vi.fn(),
      },
      providerAccounts: {
        list: () => [],
        hasCredential: () => false,
        getCredentialStatus: () => 'missing',
      },
      providerModelActivation: { registerDirectProviderModel },
      providerModelRepair: { repairUnadmittedProviderModels: vi.fn() },
    });

    const models = useCase.read().providers[0]?.models ?? [];
    expect(models.filter(model => model.capabilities.includes('image_generation'))).toEqual([
      {
        materialized: false,
        provider_model_id: 'gpt-image-x',
        display_name: 'GPT Image X',
        picker_enabled: false,
        runtime_available: false,
        capabilities: ['image_generation'],
        image_input: false,
      },
    ]);
    expect(models.filter(model => model.capabilities.includes('chat')).map(model => model.provider_model_id))
      .toEqual(['gpt-existing', 'gpt-new']);

    await useCase.activateProviderModel('configured-openai', 'gpt-image-x');
    expect(registerDirectProviderModel).toHaveBeenCalledWith({
      provider_connection_definition_id: 'openai-api',
      provider_model_id: 'gpt-image-x',
    });
  });

  it('拒绝用另一个 Provider 的裸模型 ID 绕过 configured provider 归属', async () => {
    const useCase = createModelPickerUseCase({
      discoveredModels: { read: () => undefined, readAvailable: () => undefined },
      providerModelRefresh: { supports: () => false, refresh: vi.fn() },
      providerCatalog: {
        list: () => [openai],
        getConnection: id =>
          id === openAiConnection.id
            ? { provider: openai, connection: openAiConnection }
            : undefined,
      },
      providerConfigurations: {
        list: () => [
          {
            id: 'configured-openai',
            provider_definition_id: 'openai',
            provider_connection_definition_id: 'openai-api',
            models: [{ provider_model_id: 'gpt-existing', model_config_id: 'model-gpt-existing' }],
          },
        ],
        getByModelConfigId: () => undefined,
      },
      modelCatalog: {
        getModels: () => [],
        getUnadmittedUserModels: () => [],
        getModel: () => undefined,
        getInferenceEndpoints: () => [],
        getCustomApiGroups: () => [],
        hasCredential: () => false,
        getCredentialStatus: () => 'missing',
      },
      preferences: {
        read: () => ({ provider_preferences: [], model_preferences: [] }),
        setProviderVisibility: vi.fn(),
        setModelVisibility: vi.fn(),
      },
      providerAccounts: {
        list: () => [],
        hasCredential: () => false,
        getCredentialStatus: () => 'missing',
      },
      providerModelActivation: { registerDirectProviderModel: vi.fn() },
      providerModelRepair: { repairUnadmittedProviderModels: vi.fn() },
    });

    await expect(
      useCase.activateProviderModel('configured-openai', 'claude-foreign')
    ).rejects.toMatchObject({ code: 'model_picker.provider_model_not_found' });
  });

  it('刷新先按支持情况拉取最新目录，再按 Provider 定义修复停用成员；没有在线刷新的 bundled Provider 也修复', async () => {
    const calls: string[] = [];
    const build = (supportsRefresh: boolean) =>
      createModelPickerUseCase({
        discoveredModels: { read: () => undefined, readAvailable: () => undefined },
        providerModelRefresh: {
          supports: () => supportsRefresh,
          refresh: vi.fn(async () => {
            calls.push('refresh');
          }),
        },
        providerCatalog: {
          list: () => [openai],
          getConnection: id =>
            id === openAiConnection.id
              ? { provider: openai, connection: openAiConnection }
              : undefined,
        },
        providerConfigurations: {
          list: () => [
            {
              id: 'configured-openai',
              provider_definition_id: 'openai',
              provider_connection_definition_id: 'openai-api',
              models: [
                { provider_model_id: 'gpt-existing', model_config_id: 'model-gpt-existing' },
              ],
            },
          ],
          getByModelConfigId: () => undefined,
        },
        modelCatalog: {
          getModels: () => [],
          getUnadmittedUserModels: () => [],
          getModel: () => undefined,
          getInferenceEndpoints: () => [],
          getCustomApiGroups: () => [],
          hasCredential: () => false,
          getCredentialStatus: () => 'missing',
        },
        preferences: {
          read: () => ({ provider_preferences: [], model_preferences: [] }),
          setProviderVisibility: vi.fn(),
          setModelVisibility: vi.fn(),
        },
        providerAccounts: {
          list: () => [],
          hasCredential: () => false,
          getCredentialStatus: () => 'missing',
        },
        providerModelActivation: { registerDirectProviderModel: vi.fn() },
        providerModelRepair: {
          repairUnadmittedProviderModels: vi.fn(async (connectionId: string) => {
            calls.push(`repair:${connectionId}`);
          }),
        },
      });

    await build(true).refreshProviderModels('configured-openai');
    expect(calls).toEqual(['refresh', 'repair:openai-api']);
    calls.length = 0;
    await build(false).refreshProviderModels('configured-openai');
    expect(calls).toEqual(['repair:openai-api']);
  });
});
