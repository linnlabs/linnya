import { createPinia, setActivePinia } from 'pinia';
import type {
  ModelPickerConfiguredProvider,
  ModelPickerMaterializedModel,
  ModelPickerSnapshot,
} from '@app/schemas/model-picker';
import type { ReasoningEffort } from '@linnlabs/linnkit/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildConversationModelSelectOptions,
  loadModelPicker,
  startModelCatalogLifecycle,
  stopModelCatalogLifecycle,
  useModelCatalogReadModel,
  useModelPickerReadModel,
  useModelPurposeBindings,
  type ConversationModelSelectOption,
  type ModelCatalogItem,
} from '@/domains/model-configuration';

import { encodeConversationModelReasoningSelection } from '../functions/conversationModelReasoningSelection';
import { useConversationModelSelection } from './useConversationModelSelection';

const http = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>() }));

vi.mock('@shared/services/localApiClient', () => ({
  apiFetch: http.fetch,
  getApiBaseUrl: async () => 'http://fixture.local',
}));

const modelId = 'custom-claude';
const otherModelId = 'other-model';
const currentReasoning: NonNullable<ModelCatalogItem['reasoning']> = {
  supported_efforts: ['low', 'medium', 'high', 'xhigh'],
  default_effort: 'medium',
};

function catalogResponse(reasoning: ModelCatalogItem['reasoning']): Response {
  const models: ModelCatalogItem[] = [
    {
      id: modelId,
      model_name: 'claude-sonnet-5-5',
      display_name: 'Claude Sonnet',
      catalog_source: 'user',
      capabilities: ['chat'],
      ...(reasoning ? { reasoning } : {}),
    },
    { id: otherModelId, catalog_source: 'user', capabilities: ['chat'] },
  ];
  return Response.json({ models });
}

const pickerSnapshot: ModelPickerSnapshot = {
  providers: [],
  unassigned_unadmitted_models: [],
  custom_models: [modelId, otherModelId].map(id => ({
    materialized: true,
    model_config_id: id,
    display_name: id === modelId ? 'Claude Sonnet' : 'Other model',
    capabilities: ['chat'],
    picker_enabled: true,
    runtime_available: true,
    image_input: false,
  })),
};

const cases: readonly {
  readonly label: string;
  readonly initialReasoning: ModelCatalogItem['reasoning'];
  readonly selectedEffort: ReasoningEffort | null;
}[] = [
  { label: '未选择强度时采用 medium', initialReasoning: undefined, selectedEffort: null },
  {
    label: '旧 off 不再支持时显示有效 medium 并保留偏好',
    initialReasoning: {
      supported_efforts: ['off', 'low', 'medium', 'high'],
      default_effort: 'medium',
    },
    selectedEffort: 'off',
  },
];

describe('对话模型菜单接纳更新后的 reasoning 能力', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    http.fetch.mockReset();
    vi.stubGlobal('window', { electronAPI: { on: vi.fn(() => vi.fn()) } });
  });

  afterEach(() => {
    stopModelCatalogLifecycle();
    vi.unstubAllGlobals();
  });

  it.each(cases)('$label，目录更新不要求重新选择或注册模型', async scenario => {
    http.fetch.mockResolvedValueOnce(catalogResponse(scenario.initialReasoning));
    await startModelCatalogLifecycle();
    http.fetch.mockResolvedValueOnce(Response.json(pickerSnapshot));
    await loadModelPicker();

    const modelPicker = useModelPickerReadModel();
    const bindings = useModelPurposeBindings();
    const selection = useConversationModelSelection({
      modelCatalog: useModelCatalogReadModel(),
      modelPicker,
      modelBindings: bindings,
      hasImageDrafts: () => false,
      isDisabled: () => false,
      conversationMessage: key => key,
    });
    selection.selectPrimaryModelMenuValue(
      scenario.selectedEffort
        ? encodeConversationModelReasoningSelection(modelId, scenario.selectedEffort)
        : modelId
    );

    const initialOption = selection.modelSelectOptions.value.find(option => option.value === modelId);
    if (scenario.selectedEffort === null) {
      expect(initialOption?.children).toBeUndefined();
      expect(bindings.effectivePrimaryReasoningEffort.value).toBeNull();
    } else {
      expect(initialOption?.children).toContainEqual(expect.objectContaining({
        value: encodeConversationModelReasoningSelection(modelId, 'off'),
        selected: true,
      }));
      expect(bindings.effectivePrimaryReasoningEffort.value).toBe('off');
    }

    // 同一个选择器实例只重读目录；能力更新不依赖重新创建 picker 或重写用户绑定。
    const previousPickerSnapshot = modelPicker.snapshot.value;
    http.fetch.mockResolvedValueOnce(catalogResponse(currentReasoning));
    await startModelCatalogLifecycle();

    const updatedOption = selection.modelSelectOptions.value.find(option => option.value === modelId);
    expect(updatedOption?.children?.filter(option => !option.isGroup)).toEqual(
      currentReasoning.supported_efforts.map(effort => ({
        value: encodeConversationModelReasoningSelection(modelId, effort),
        text: `conversation.input.reasoning.${effort}`,
        selected: effort === 'medium',
      }))
    );
    expect(updatedOption?.text).toBe('Claude Sonnet · conversation.input.reasoning.medium');
    expect(modelPicker.snapshot.value).toBe(previousPickerSnapshot);
    expect(selection.primaryModelValue.value).toBe(modelId);
    expect(bindings.selections.primaryModelId.value).toBe(modelId);
    expect(bindings.effectivePrimaryReasoningEffort.value).toBe('medium');
    expect(bindings.selections.primaryReasoningEffort.value).toBe(scenario.selectedEffort);

    // 切换回来仍保留按模型记忆的原偏好，而不是把读时降级结果保存成用户选择。
    selection.selectPrimaryModelMenuValue(otherModelId);
    selection.selectPrimaryModelMenuValue(modelId);
    expect(selection.primaryModelValue.value).toBe(modelId);
    expect(bindings.selections.primaryReasoningEffort.value).toBe(scenario.selectedEffort);
    expect(bindings.effectivePrimaryReasoningEffort.value).toBe('medium');
    expect(http.fetch.mock.calls.map(([url]) => url)).toEqual([
      'http://fixture.local/api/v1/models',
      'http://fixture.local/api/v1/model-picker',
      'http://fixture.local/api/v1/models',
    ]);
  });
});

function openAiModel(id: string, displayName: string): ModelPickerMaterializedModel {
  return {
    materialized: true,
    model_config_id: id,
    provider_model_id: id,
    display_name: displayName,
    capabilities: ['chat'],
    picker_enabled: true,
    runtime_available: true,
    image_input: true,
  };
}

function openAiConnection(
  connection: 'api' | 'subscription',
  models: ModelPickerConfiguredProvider['models'],
  pickerEnabled = true
): ModelPickerConfiguredProvider {
  const isApi = connection === 'api';
  return {
    configured_provider_id: `configured-${connection}`,
    provider_definition_id: 'openai',
    provider_connection_definition_id: isApi ? 'openai-api' : 'openai-chatgpt-subscription',
    display_name: 'OpenAI',
    connection_display_name: isApi ? 'OpenAI API' : 'ChatGPT 订阅',
    can_refresh_models: true,
    credential_kind: isApi ? 'api_key' : 'provider_account',
    kind: 'direct',
    picker_enabled: pickerEnabled,
    credential_available: true,
    unadmitted_models: [],
    models,
  };
}

describe('同一品牌接入 API 与订阅两条连接', () => {
  const api = openAiConnection('api', [
    openAiModel('api-gpt', 'GPT-5.6'),
    openAiModel('api-only', 'GPT-5.6 mini'),
  ]);
  const subscription = openAiConnection('subscription', [
    openAiModel('subscription-gpt', 'GPT-5.6'),
  ]);

  beforeEach(async () => {
    setActivePinia(createPinia());
    http.fetch.mockReset();
    vi.stubGlobal('window', { electronAPI: { on: vi.fn(() => vi.fn()) } });
    http.fetch.mockResolvedValueOnce(
      Response.json({
        models: ['api-gpt', 'api-only', 'subscription-gpt'].map(id => ({
          id,
          display_name: id === 'api-only' ? 'GPT-5.6 mini' : 'GPT-5.6',
          catalog_source: 'user',
          capabilities: ['chat'],
        })),
      })
    );
    await startModelCatalogLifecycle();
  });

  afterEach(() => {
    stopModelCatalogLifecycle();
    vi.unstubAllGlobals();
  });

  async function openMenus(providers: ModelPickerConfiguredProvider[]) {
    http.fetch.mockResolvedValueOnce(
      Response.json({ providers, custom_models: [], unassigned_unadmitted_models: [] })
    );
    await loadModelPicker();
    const modelPicker = useModelPickerReadModel();
    const bindings = useModelPurposeBindings();
    const selection = useConversationModelSelection({
      modelCatalog: useModelCatalogReadModel(),
      modelPicker,
      modelBindings: bindings,
      hasImageDrafts: () => false,
      isDisabled: () => false,
      conversationMessage: key => key,
    });
    const names = (options: readonly ConversationModelSelectOption[]) =>
      options.flatMap(option =>
        option.children
          ? [[option.text, Object.fromEntries(option.children.map(child => [String(child.value), child.text]))]]
          : []
      );
    return {
      bindings,
      selection,
      conversation: () => names(selection.modelSelectOptions.value),
      settings: () =>
        names(
          buildConversationModelSelectOptions({
            snapshot: modelPicker.snapshot.value,
            labels: { providerGroup: '', customGroup: '', unavailable: '' },
          })
        ),
    };
  }

  it.each([
    ['API 在前', [api, subscription]],
    ['订阅在前', [subscription, api]],
  ])('%s：对话与设置都只有一个 OpenAI，同名模型写明连接，选中后绑定对应的那条', async (_, providers) => {
    const menus = await openMenus(providers);
    expect(menus.conversation()).toEqual([
      [
        'OpenAI',
        {
          'api-gpt': 'GPT-5.6 · OpenAI API',
          'api-only': 'GPT-5.6 mini',
          'subscription-gpt': 'GPT-5.6 · ChatGPT 订阅',
        },
      ],
    ]);
    expect(menus.conversation()).toEqual(menus.settings());

    for (const id of ['subscription-gpt', 'api-gpt']) {
      menus.selection.selectPrimaryModelMenuValue(id);
      expect(menus.bindings.selections.primaryModelId.value).toBe(id);
    }
  });

  it('隐藏其中一条连接后不再有歧义，名称不带后缀', async () => {
    const menus = await openMenus([api, openAiConnection('subscription', subscription.models, false)]);
    menus.selection.selectPrimaryModelMenuValue('api-gpt');
    expect(menus.conversation()).toEqual([
      ['OpenAI', { 'api-gpt': 'GPT-5.6', 'api-only': 'GPT-5.6 mini' }],
    ]);
  });

  it('当前模型所在的连接被隐藏时仍留在菜单里，并与另一条连接的同名模型区分开', async () => {
    const menus = await openMenus([api, subscription]);
    menus.selection.selectPrimaryModelMenuValue('subscription-gpt');
    const reopened = await openMenus([
      api,
      openAiConnection('subscription', subscription.models, false),
    ]);
    expect(reopened.selection.primaryModelValue.value).toBe('subscription-gpt');
    expect(reopened.conversation()).toEqual([
      [
        'OpenAI',
        {
          'api-gpt': 'GPT-5.6 · OpenAI API',
          'api-only': 'GPT-5.6 mini',
          'subscription-gpt': 'GPT-5.6 · ChatGPT 订阅',
        },
      ],
    ]);
  });
});
