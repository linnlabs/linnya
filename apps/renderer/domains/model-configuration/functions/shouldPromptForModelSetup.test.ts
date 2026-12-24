import { describe, expect, it } from 'vitest';
import { shouldPromptForModelSetup } from './shouldPromptForModelSetup';

describe('shouldPromptForModelSetup', () => {
  it('snapshot 未加载或输入不可用时不遮挡输入区', () => {
    expect(shouldPromptForModelSetup(null, false)).toBe(false);
    expect(
      shouldPromptForModelSetup(
        { providers: [], custom_models: [], unassigned_unadmitted_models: [] },
        true
      )
    ).toBe(false);
  });

  it('没有供应商时，只有自定义的对话模型才算已经配好；只加了图片、嵌入等模型仍要提示', () => {
    const withCustomModel = (capability?: string) =>
      shouldPromptForModelSetup(
        {
          providers: [],
          unassigned_unadmitted_models: [],
          custom_models: capability
            ? [
                {
                  materialized: true,
                  model_config_id: 'custom-model',
                  display_name: 'Custom model',
                  picker_enabled: true,
                  runtime_available: true,
                  capabilities: [capability],
                  image_input: false,
                },
              ]
            : [],
        },
        false
      );
    expect(withCustomModel()).toBe(true);
    expect(withCustomModel('embedding')).toBe(true);
    expect(withCustomModel('chat')).toBe(false);
  });

  it('已有 Provider 时不再提示，即使没有自定义模型', () => {
    expect(
      shouldPromptForModelSetup(
        {
          providers: [
            {
              configured_provider_id: 'configured-openai',
              provider_definition_id: 'openai',
              provider_connection_definition_id: 'openai-api',
              display_name: 'OpenAI',
              connection_display_name: 'OpenAI API',
              can_refresh_models: true,
              credential_kind: 'api_key',
              kind: 'direct',
              picker_enabled: true,
              credential_available: true,
              unadmitted_models: [],
              models: [],
            },
          ],
          custom_models: [],
          unassigned_unadmitted_models: [],
        },
        false
      )
    ).toBe(false);
  });
});
