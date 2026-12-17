// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useUIStore } from '@/shared/stores/ui';
import { useModelPickerStore } from '../features/model-picker/store/modelPickerStore';
import type { OllamaModelDiscoveryPort } from '../features/ollama-model-registration/definitions/ollamaModelRegistrationGateway';
import { ProviderAccountAuthorizationError } from '../features/provider-account-model-registration/definitions/providerAccountAuthorizationError';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  registerOllama: vi.fn(),
  registerCustomApi: vi.fn(),
  discoverModels: vi.fn(),
  listModels: vi.fn<OllamaModelDiscoveryPort['listModels']>(),
  loadModels: vi.fn(),
  loadModelPicker: vi.fn(),
  loadProviders: vi.fn(),
  getChatGptStatus: vi.fn(),
  authorizeChatGpt: vi.fn(),
  disconnectChatGpt: vi.fn(),
}));

vi.mock(
  '../features/ollama-model-registration/infrastructure/httpOllamaModelRegistrationGateway',
  () => ({
    httpOllamaModelRegistrationGateway: { register: mocks.registerOllama },
  })
);

vi.mock('../features/ollama-model-registration/infrastructure/ollamaModelDiscoveryPort', () => ({
  createOllamaModelDiscoveryPort: () => ({ listModels: mocks.listModels }),
}));

vi.mock(
  '../features/custom-model-registration/infrastructure/httpCustomApiModelRegistrationGateway',
  () => ({
    httpCustomApiModelRegistrationGateway: {
      register: mocks.registerCustomApi,
      discoverModels: (...args: unknown[]) => mocks.discoverModels(...args),
    },
  })
);

vi.mock('../features/model-catalog/infrastructure/httpModelCatalogGateway', () => ({
  httpModelCatalogGateway: {
    load: mocks.loadModels,
  },
}));

vi.mock('../features/provider-catalog/infrastructure/httpProviderCatalogGateway', () => ({
  httpProviderCatalogGateway: {
    load: mocks.loadProviders,
  },
}));

vi.mock('../features/model-picker/infrastructure/httpModelPickerGateway', () => ({
  httpModelPickerGateway: {
    load: mocks.loadModelPicker,
  },
}));

vi.mock(
  '../features/provider-account-model-registration/infrastructure/httpProviderAccountAuthorizationGateway',
  () => ({
    httpProviderAccountAuthorizationGateway: {
      getChatGptStatus: mocks.getChatGptStatus,
      authorizeChatGpt: mocks.authorizeChatGpt,
      disconnectChatGpt: mocks.disconnectChatGpt,
    },
  })
);

vi.mock('@/domains/settings/public', async importOriginal => {
  const actual = await importOriginal<typeof import('@/domains/settings/public')>();
  return {
    ...actual,
    useSettingsLocalization: () => ({
      settingsMessage: (key: string) => key,
    }),
  };
});

import ModelRegistrationSettingsPage from '../ui/ModelRegistrationSettingsPage.vue';
import { openEmbeddingModelRegistration } from '../orchestration/openEmbeddingModelRegistration';

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await nextTick();
}

function inputValues(section: Element): string[] {
  return Array.from(section.querySelectorAll('input')).map(input => input.value);
}

function providerTrigger(container: Element): HTMLButtonElement {
  const providerRow = Array.from(container.querySelectorAll('.settings-row')).find(row =>
    row.textContent?.includes('settings.addModel.provider.label')
  );
  const trigger = providerRow?.querySelector<HTMLButtonElement>('.select-trigger');
  if (!trigger) throw new Error('Provider selector trigger not found');
  return trigger;
}

function quickOption(container: Element, optionText: string): HTMLButtonElement {
  const option = Array.from(
    container.querySelectorAll<HTMLButtonElement>('.model-registration-quick-option')
  ).find(candidate => candidate.textContent?.trim() === optionText);
  if (!option) throw new Error(`Quick provider option not found: ${optionText}`);
  return option;
}

async function selectQuickOption(container: Element, optionText: string): Promise<void> {
  quickOption(container, optionText).click();
  await flushUi();
}

async function selectOtherProvider(container: Element, optionText: string): Promise<void> {
  quickOption(container, 'settings.addModel.quick.other').click();
  await nextTick();

  const option = Array.from(document.querySelectorAll<HTMLButtonElement>('.select-option')).find(
    candidate => candidate.textContent?.trim() === optionText
  );
  if (!option) throw new Error(`Other provider option not found: ${optionText}`);
  option.click();
  await flushUi();
}

function setInputValue(container: Element, placeholder: string, value: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`);
  if (!input) throw new Error(`Input not found: ${placeholder}`);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input;
}

async function selectProvider(container: Element, optionText: string): Promise<void> {
  providerTrigger(container).click();
  await nextTick();
  const option = Array.from(document.querySelectorAll<HTMLButtonElement>('.select-option')).find(
    candidate => candidate.textContent?.trim() === optionText
  );
  if (!option) throw new Error(`Provider option not found: ${optionText}`);
  option.click();
  await flushUi();
}

async function selectConnection(container: Element, optionText: string): Promise<void> {
  const connectionRow = Array.from(container.querySelectorAll('.settings-row')).find(row =>
    row.textContent?.includes('settings.addModel.connection.label')
  );
  const option = Array.from(
    connectionRow?.querySelectorAll<HTMLLabelElement>('.radio-item') ?? []
  ).find(candidate => candidate.textContent?.trim() === optionText);
  if (!option) throw new Error(`Connection option not found: ${optionText}`);
  option.click();
  await flushUi();
}

describe('ModelRegistrationSettingsPage', () => {
  let app: App<Element> | undefined;
  let container: HTMLDivElement;

  beforeEach(() => {
    mocks.registerOllama.mockReset();
    mocks.registerCustomApi.mockReset();
    mocks.listModels.mockReset();
    mocks.loadModels.mockReset();
    mocks.loadModelPicker.mockReset();
    mocks.loadProviders.mockReset();
    mocks.getChatGptStatus.mockReset();
    mocks.authorizeChatGpt.mockReset();
    mocks.disconnectChatGpt.mockReset();
    mocks.registerCustomApi.mockResolvedValue({ model_id: 'custom-model' });
    mocks.registerOllama.mockResolvedValue({
      model_id: 'ollama-model',
      provider_definition_id: 'ollama',
      provider_connection_definition_id: 'ollama',
      provider_model_id: 'qwen3:8b',
    });
    mocks.listModels.mockResolvedValue(['qwen3:8b']);
    mocks.getChatGptStatus.mockResolvedValue({
      account_id: 'chatgpt-subscription',
      provider_connection_definition_id: 'openai-chatgpt-subscription',
      status: 'disconnected',
    });
    mocks.authorizeChatGpt.mockResolvedValue({
      account_id: 'chatgpt-subscription',
      provider_connection_definition_id: 'openai-chatgpt-subscription',
      status: 'connected',
    });
    mocks.disconnectChatGpt.mockResolvedValue({
      account_id: 'chatgpt-subscription',
      provider_connection_definition_id: 'openai-chatgpt-subscription',
      status: 'disconnected',
    });
    mocks.loadModels.mockResolvedValue({
      models: [],
    });
    mocks.loadModelPicker.mockResolvedValue({
      providers: [],
      custom_models: [],
      unassigned_unadmitted_models: [],
    });
    mocks.loadProviders.mockResolvedValue({
      generation: {
        id: 'test-generation',
        source_url: 'https://models.dev/api.json',
        source_sha256: 'a'.repeat(64),
        synced_at: '2026-08-20T00:00:00.000Z',
        policy_version: 1,
      },
      providers: [
        {
          id: 'openai',
          display_name: 'OpenAI',
          connections: [
            {
              id: 'openai-api',
              display_name: 'OpenAI API',
              kind: 'direct',
              release_status: 'stable',
              setup_fields: [{ id: 'api_key', kind: 'secret', required: true, label: 'API Key' }],
              model_discovery: 'bundled',
              models: [
                {
                  id: 'gpt-test',
                  display_name: 'GPT Test',
                  release_status: 'active',
                  context_window_tokens: 256000,
                  max_input_tokens: 240000,
                  max_output_tokens: 16384,
                  capabilities: { image_input: true, tool_call: true, reasoning: true },
                },
              ],
            },
            {
              id: 'openai-chatgpt-subscription',
              display_name: 'ChatGPT 订阅',
              kind: 'direct',
              release_status: 'preview',
              setup_fields: [
                {
                  id: 'authorization',
                  kind: 'oauth',
                  required: true,
                  label: '使用 ChatGPT 登录',
                },
              ],
              model_discovery: 'account_catalog',
              models: [],
            },
          ],
        },
        {
          id: 'anthropic',
          display_name: 'Anthropic',
          connections: [
            {
              id: 'anthropic',
              display_name: 'Anthropic',
              kind: 'direct',
              release_status: 'stable',
              setup_fields: [{ id: 'api_key', kind: 'secret', required: true, label: 'API Key' }],
              model_discovery: 'bundled',
              models: [
                {
                  id: 'claude-sonnet',
                  display_name: 'Claude Sonnet',
                  release_status: 'active',
                  context_window_tokens: 200000,
                  max_input_tokens: 180000,
                  max_output_tokens: 8192,
                  capabilities: { image_input: true, tool_call: true, reasoning: true },
                },
              ],
            },
          ],
        },
        {
          id: 'deepseek',
          display_name: 'DeepSeek',
          connections: [
            {
              id: 'deepseek',
              display_name: 'DeepSeek',
              setup_help_url: 'https://platform.deepseek.com/api_keys',
              kind: 'direct',
              release_status: 'stable',
              setup_fields: [{ id: 'api_key', kind: 'secret', required: true, label: 'API Key' }],
              model_discovery: 'bundled',
              models: [
                {
                  id: 'deepseek-chat',
                  display_name: 'DeepSeek Chat',
                  release_status: 'active',
                  context_window_tokens: 128000,
                  max_input_tokens: 120000,
                  max_output_tokens: 8192,
                  capabilities: { image_input: false, tool_call: true, reasoning: false },
                },
              ],
            },
          ],
        },
        {
          id: 'zai',
          display_name: '智谱 AI（GLM）',
          connections: [
            {
              id: 'zai',
              display_name: '智谱 AI（GLM）',
              setup_help_url: 'https://open.bigmodel.cn/usercenter/apikeys',
              kind: 'direct',
              release_status: 'stable',
              setup_fields: [{ id: 'api_key', kind: 'secret', required: true, label: 'API Key' }],
              model_discovery: 'bundled',
              models: [
                {
                  id: 'glm-test',
                  display_name: 'GLM Test',
                  release_status: 'active',
                  context_window_tokens: 128000,
                  max_input_tokens: 120000,
                  max_output_tokens: 8192,
                  capabilities: { image_input: false, tool_call: true, reasoning: false },
                },
              ],
            },
          ],
        },
        {
          id: 'ollama',
          display_name: 'Ollama',
          connections: [
            {
              id: 'ollama',
              display_name: 'Ollama 本地',
              kind: 'local_runtime',
              release_status: 'preview',
              setup_fields: [
                {
                  id: 'service_url',
                  kind: 'url',
                  required: true,
                  label: '服务地址',
                  default_value: 'http://127.0.0.1:11434',
                },
              ],
              model_discovery: 'local_runtime',
              models: [],
            },
            {
              id: 'ollama-cloud',
              display_name: 'Ollama Cloud',
              setup_help_url: 'https://ollama.com/settings/keys',
              kind: 'direct',
              release_status: 'preview',
              setup_fields: [{ id: 'api_key', kind: 'secret', required: true, label: 'API Key' }],
              model_discovery: 'bundled',
              models: [
                {
                  id: 'glm-5.3',
                  display_name: 'GLM-5.3',
                  release_status: 'active',
                  context_window_tokens: 1_000_000,
                  max_input_tokens: 934_464,
                  max_output_tokens: 65_536,
                  capabilities: { image_input: true, tool_call: true, reasoning: true },
                },
              ],
            },
          ],
        },
      ],
      total: 4,
    });
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    app?.unmount();
    container.remove();
    app = undefined;
    vi.useRealTimers();
  });

  async function openLocalOllama(): Promise<HTMLElement> {
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();
    await selectQuickOption(container, 'Ollama Cloud');
    await selectConnection(container, 'Ollama 本地');
    const form = container.querySelector<HTMLElement>('[data-registration-kind="ollama"]');
    if (!form) throw new Error('Local Ollama form not found');
    return form;
  }

  async function selectOllamaModel(trigger: HTMLButtonElement, modelName: string): Promise<void> {
    trigger.click();
    await nextTick();
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('.select-option'))
      .find(candidate => candidate.textContent?.trim() === modelName);
    if (!option) throw new Error('Discovered local model not found');
    option.click();
    await flushUi();
  }

  it('首屏展示常用 Provider、其他供应商和自定义 API 入口', async () => {
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();

    const sections = container.querySelectorAll('.settings-section');
    expect(sections).toHaveLength(1);
    expect(sections[0]?.textContent).toContain('settings.addModel.quick.title');
    expect(sections[0]?.textContent).toContain('OpenAI');
    expect(sections[0]?.textContent).toContain('Claude');
    expect(sections[0]?.textContent).toContain('DeepSeek');
    expect(sections[0]?.textContent).toContain('Ollama Cloud');
    expect(sections[0]?.textContent).toContain('settings.addModel.quick.other');
    expect(sections[0]?.textContent).toContain('settings.addModel.quick.customApi');
    expect(container.querySelector('.settings-row .select-trigger')).toBeNull();
    expect(container.querySelector('[data-registration-kind="custom-provider"]')).toBeNull();
    expect(container.querySelector('[data-registration-kind="direct-provider"]')).toBeNull();
    expect(container.querySelector('[data-registration-kind="ollama"]')).toBeNull();
    expect(mocks.listModels).not.toHaveBeenCalled();
  });

  it('Provider 选择统一来自自定义入口和公开目录，内部 endpoint 不进入选项', async () => {
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();

    await selectQuickOption(container, 'settings.addModel.quick.customApi');
    providerTrigger(container).click();
    await nextTick();

    const providerOptionTexts = Array.from(document.querySelectorAll('.select-option')).map(
      option => option.textContent?.trim()
    );
    expect(providerOptionTexts).toEqual([
      'settings.addModel.provider.customOption',
      'OpenAI',
      'Anthropic',
      'DeepSeek',
      '智谱 AI（GLM）',
      'Ollama',
    ]);
    expect(document.body.textContent).not.toContain('xiaoxiao.work.gd');
  });

  it('其他供应商选择后进入相同的 Provider 接入详情', async () => {
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();

    await selectOtherProvider(container, '智谱 AI（GLM）');

    expect(providerTrigger(container).textContent).toContain('智谱 AI（GLM）');
    expect(container.querySelector('[data-registration-kind="direct-provider"]')).not.toBeNull();
    expect(container.querySelector('.model-registration-quick-options')).toBeNull();
    expect(container.querySelector('.settings-external-link-icon')).not.toBeNull();
  });

  it.each([
    { entry: 'quick', optionText: 'Claude', kind: 'direct-provider' },
    { entry: 'quick', optionText: 'Ollama Cloud', kind: 'direct-provider' },
    { entry: 'quick', optionText: 'DeepSeek', kind: 'direct-provider' },
    { entry: 'other', optionText: '智谱 AI（GLM）', kind: 'direct-provider' },
  ] as const)(
    '返回供应商选择后再次进入同一 $optionText，仍显示接入表单',
    async ({ entry, optionText, kind }) => {
      app = createApp(ModelRegistrationSettingsPage);
      app.use(createPinia());
      app.mount(container);
      await flushUi();

      const enter = async (): Promise<void> => {
        if (entry === 'quick') await selectQuickOption(container, optionText);
        else await selectOtherProvider(container, optionText);
      };

      await enter();
      expect(container.querySelector(`[data-registration-kind="${kind}"]`)).not.toBeNull();

      container.querySelector<HTMLButtonElement>('.model-registration-back-button')?.click();
      await flushUi();
      expect(container.querySelector('.model-registration-quick-options')).not.toBeNull();

      await enter();
      expect(container.querySelector(`[data-registration-kind="${kind}"]`)).not.toBeNull();
      expect(container.querySelector('input[type="password"]')).not.toBeNull();
    }
  );

  it.each(['opencode-go', 'zai'])(
    '已连接 %s 入口仍可找到，并导航到相应管理页',
    async connectionId => {
      if (connectionId === 'opencode-go') {
        mocks.loadProviders.mockResolvedValue({
          generation: {
            id: 'test',
            source_url: 'https://models.dev/api.json',
            source_sha256: 'a'.repeat(64),
            synced_at: '2026-10-19T00:00:00Z',
            policy_version: 1,
          },
          providers: [
            {
              id: connectionId,
              display_name: 'OpenCode Go',
              connections: [
                {
                  id: connectionId,
                  display_name: 'OpenCode Go',
                  kind: 'direct',
                  release_status: 'preview',
                  setup_fields: [
                    { id: 'api_key', kind: 'secret', required: true, label: 'API Key' },
                  ],
                  model_discovery: 'bundled',
                  models: [],
                },
              ],
            },
          ],
          total: 1,
        });
      }
      const pinia = createPinia();
      setActivePinia(pinia);
      useModelPickerStore().replaceSnapshot({
        providers: [
          {
            configured_provider_id: 'configured-target',
            provider_definition_id: connectionId,
            provider_connection_definition_id: connectionId,
            display_name: connectionId,
            connection_display_name: connectionId,
            can_refresh_models: true,
            kind: 'direct',
            credential_kind: 'api_key',
            picker_enabled: false,
            credential_available: true,
            unadmitted_models: [],
            models: [],
          },
        ],
        custom_models: [],
        unassigned_unadmitted_models: [],
      });
      app = createApp(ModelRegistrationSettingsPage);
      app.use(pinia);
      app.mount(container);
      await flushUi();
      const connectedLabel = 'settings.addModel.provider.connected';
      if (connectionId === 'opencode-go') {
        const button = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
          candidate => candidate.textContent?.includes('OpenCode Go')
        );
        expect(button?.textContent).toContain(connectedLabel);
        button?.click();
        await flushUi();
      } else {
        await selectOtherProvider(container, `智谱 AI（GLM） · ${connectedLabel}`);
      }
      expect(useUIStore().settingsInitialTabId).toBe('model-management');
      expect(useModelPickerStore().managementProviderId).toBe('configured-target');
      expect(container.querySelector('[data-registration-kind="direct-provider"]')).toBeNull();
    }
  );

  it('已连接 API 的品牌仍可添加尚未配置的账号接入', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    useModelPickerStore().replaceSnapshot({
      providers: [
        {
          configured_provider_id: 'configured-api',
          provider_definition_id: 'openai',
          provider_connection_definition_id: 'openai-api',
          display_name: 'OpenAI',
          connection_display_name: 'OpenAI API',
          can_refresh_models: true,
          kind: 'direct',
          credential_kind: 'api_key',
          picker_enabled: true,
          credential_available: true,
          unadmitted_models: [],
          models: [],
        },
      ],
      custom_models: [],
      unassigned_unadmitted_models: [],
    });
    app = createApp(ModelRegistrationSettingsPage);
    app.use(pinia);
    app.mount(container);
    await flushUi();
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      candidate => candidate.textContent?.includes('OpenAI')
    );
    button?.click();
    await flushUi();
    await selectConnection(container, 'ChatGPT 订阅');
    expect(mocks.getChatGptStatus).toHaveBeenCalledOnce();
    expect(useUIStore().settingsInitialTabId).toBeNull();
    expect(container.querySelector('[data-registration-kind="direct-provider"]')).toBeNull();
  });

  it('账号型 Provider 授权后自动刷新模型管理，不再要求手动添加模型', async () => {
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();

    await selectQuickOption(container, 'OpenAI');
    await selectConnection(container, 'ChatGPT 订阅');

    const accountForm = container.querySelector('[data-registration-kind="provider-account"]');
    if (!accountForm) throw new Error('Provider account form not found');
    expect(accountForm.querySelector('input')).toBeNull();
    expect(accountForm.textContent).not.toContain('settings.addModel.apiKey.label');
    expect(accountForm.textContent).not.toContain('Responses');
    expect(mocks.getChatGptStatus).toHaveBeenCalledOnce();

    const connectButton = accountForm.querySelector<HTMLButtonElement>(
      '.linnya-ui-button--primary'
    );
    if (!connectButton) throw new Error('ChatGPT sign-in button not found');
    connectButton.click();
    await vi.waitFor(() => {
      expect(accountForm.textContent).toContain('settings.addModel.account.connected');
      expect(mocks.loadModels).toHaveBeenCalledOnce();
      expect(mocks.loadModelPicker).toHaveBeenCalledOnce();
    });
    expect(mocks.authorizeChatGpt).toHaveBeenCalledOnce();
    expect(accountForm.textContent).not.toContain('settings.addModel.modelName.label');
  });

  it('授权已落盘但模型同步失败时，更新登录状态、刷新目录并保留同步错误', async () => {
    const message = 'ChatGPT 已授权，但本地模型同步失败';
    mocks.authorizeChatGpt.mockRejectedValue(
      new ProviderAccountAuthorizationError(
        'provider_account.model_synchronization_failed',
        message
      )
    );
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();
    await selectQuickOption(container, 'OpenAI');
    await selectConnection(container, 'ChatGPT 订阅');
    mocks.getChatGptStatus.mockResolvedValue({
      account_id: 'chatgpt-subscription',
      provider_connection_definition_id: 'openai-chatgpt-subscription',
      status: 'connected',
    });
    const accountForm = container.querySelector('[data-registration-kind="provider-account"]');
    const button = accountForm?.querySelector<HTMLButtonElement>('.linnya-ui-button--primary');
    if (!button) throw new Error('ChatGPT sign-in button not found');
    button.click();

    await vi.waitFor(() => {
      expect(accountForm?.textContent).toContain('settings.addModel.account.connected');
      expect(accountForm?.textContent).toContain(message);
      expect(mocks.loadModels).toHaveBeenCalledOnce();
      expect(mocks.loadModelPicker).toHaveBeenCalledOnce();
    });
    expect(mocks.getChatGptStatus).toHaveBeenCalledTimes(2);
  });

  it('凭据交换失败时保留未登录状态和错误，不触发模型刷新', async () => {
    const message = 'ChatGPT 授权凭据交换失败，请重新登录';
    mocks.authorizeChatGpt.mockRejectedValue(
      new ProviderAccountAuthorizationError('provider_account.token_exchange_failed', message)
    );
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();
    await selectQuickOption(container, 'OpenAI');
    await selectConnection(container, 'ChatGPT 订阅');
    const accountForm = container.querySelector('[data-registration-kind="provider-account"]');
    const button = accountForm?.querySelector<HTMLButtonElement>('.linnya-ui-button--primary');
    if (!button) throw new Error('ChatGPT sign-in button not found');
    button.click();

    await vi.waitFor(() => expect(accountForm?.textContent).toContain(message));
    expect(accountForm?.textContent).not.toContain('settings.addModel.account.connected');
    expect(button.disabled).toBe(false);
    expect(mocks.getChatGptStatus).toHaveBeenCalledOnce();
    expect(mocks.loadModels).not.toHaveBeenCalled();
    expect(mocks.loadModelPicker).not.toHaveBeenCalled();
  });

  it('切换 Provider 时只显示对应字段，并使用各自的容量来源', async () => {
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();

    await selectQuickOption(container, 'OpenAI');
    await selectConnection(container, 'OpenAI API');

    const section = container.querySelector('.settings-section');
    if (!section) throw new Error('Provider settings section not found');
    expect(container.querySelector('[data-registration-kind="custom-provider"]')).toBeNull();
    expect(container.querySelector('[data-registration-kind="direct-provider"]')).not.toBeNull();
    expect(inputValues(section)).not.toContain('256000');
    expect(inputValues(section)).not.toContain('16384');
    expect(section.textContent).not.toContain('settings.addModel.compatibility.label');

    await selectProvider(container, 'Ollama');
    await selectConnection(container, 'Ollama 本地');

    expect(container.querySelector('[data-registration-kind="direct-provider"]')).toBeNull();
    expect(container.querySelector('[data-registration-kind="ollama"]')).not.toBeNull();
    expect(inputValues(section)).toContain('32768');
    expect(inputValues(section)).toContain('4096');
    expect(inputValues(section)).not.toContain('256000');
    expect(inputValues(section)).not.toContain('16384');
    expect(mocks.listModels).toHaveBeenCalledWith('http://localhost:11434', expect.any(AbortSignal));

    await selectConnection(container, 'Ollama Cloud');

    expect(container.querySelector('[data-registration-kind="ollama"]')).toBeNull();
    expect(container.querySelector('[data-registration-kind="direct-provider"]')).not.toBeNull();
    expect(container.querySelector('.settings-external-link-icon')).not.toBeNull();
    expect(section.textContent).toContain('settings.addModel.apiKey.label');
    expect(inputValues(section)).not.toContain('32768');
    expect(inputValues(section)).not.toContain('4096');
  });

  it('快速修改 Ollama 地址会立即取消旧请求，迟到列表不会覆盖新地址的模型', async () => {
    vi.useFakeTimers();
    const form = await openLocalOllama();
    const trigger = form.querySelector<HTMLButtonElement>('.add-model-select-control .select-trigger');
    if (!trigger) throw new Error('Ollama model selector not found');
    expect(trigger.disabled).toBe(false);

    let finishOld: ((models: readonly string[]) => void) | undefined;
    mocks.listModels.mockImplementationOnce(() => new Promise(resolve => {
      finishOld = resolve;
    }));
    const oldUrl = 'http://127.0.0.1:11435';
    const newUrl = 'http://127.0.0.1:11436';
    const urlField = setInputValue(form, 'http://localhost:11434', oldUrl);
    await nextTick();
    expect(trigger.disabled).toBe(true);
    urlField.dispatchEvent(new FocusEvent('blur'));
    await vi.advanceTimersByTimeAsync(500);
    expect(mocks.listModels).toHaveBeenLastCalledWith(oldUrl, expect.any(AbortSignal));
    const oldSignal = mocks.listModels.mock.lastCall?.[1];

    mocks.listModels.mockResolvedValueOnce(['current:latest']);
    setInputValue(form, 'http://localhost:11434', newUrl);
    expect(oldSignal?.aborted).toBe(true);
    urlField.dispatchEvent(new FocusEvent('blur'));
    await vi.advanceTimersByTimeAsync(500);
    expect(mocks.listModels).toHaveBeenLastCalledWith(newUrl, expect.any(AbortSignal));

    // 即使旧适配器忽略了取消并继续交付结果，也不能覆写已经可用的新列表。
    if (!finishOld) throw new Error('Previous discovery did not start');
    finishOld(['stale:latest']);
    await flushUi();
    trigger.click();
    await nextTick();
    const options = Array.from(document.querySelectorAll('.select-option'), option => option.textContent?.trim());
    expect(options).toContain('current:latest');
    expect(options).not.toContain('stale:latest');
  });

  it('注册非默认地址的 Ollama 模型后保留该地址和列表，只同步本地模型目录', async () => {
    const form = await openLocalOllama();
    const serviceUrl = 'http://127.0.0.1:11435';
    const urlField = setInputValue(form, 'http://localhost:11434', serviceUrl);
    const refresh = form.querySelector<HTMLButtonElement>('.add-model-refresh-button');
    const trigger = form.querySelector<HTMLButtonElement>('.add-model-select-control .select-trigger');
    const submit = form.querySelector<HTMLButtonElement>('.add-model-submit button');
    if (!refresh || !trigger || !submit) throw new Error('Local Ollama form controls not found');

    const models = ['custom-address:latest', 'another-local-model:latest'];
    mocks.listModels.mockResolvedValueOnce(models);
    await flushUi();
    refresh.click();
    await vi.waitFor(() => {
      expect(mocks.listModels).toHaveBeenLastCalledWith(serviceUrl, expect.any(AbortSignal));
      expect(trigger.disabled).toBe(false);
    });
    await selectOllamaModel(trigger, models[0]);

    // 注册成功后，错误访问默认服务会失败，但表单应继续使用当前地址的已发现列表。
    mocks.listModels.mockRejectedValue(new Error('Default service is unavailable'));
    mocks.loadModelPicker.mockResolvedValueOnce({
      providers: [{
        configured_provider_id: 'configured-ollama',
        provider_definition_id: 'ollama',
        provider_connection_definition_id: 'ollama',
        display_name: 'Ollama',
        connection_display_name: 'Ollama 本地',
        can_refresh_models: false,
        kind: 'local_runtime',
        credential_kind: 'none',
        picker_enabled: true,
        credential_available: true,
        models: [],
        unadmitted_models: [],
      }],
      custom_models: [],
      unassigned_unadmitted_models: [],
    });
    submit.click();
    await vi.waitFor(() => expect(mocks.loadModelPicker).toHaveBeenCalledOnce());
    await flushUi();
    expect(container.querySelector('[data-registration-kind="ollama"]')).toBe(form);
    expect(useUIStore().settingsInitialTabId).toBeNull();
    expect(submit.textContent).toContain('settings.addModel.submit.success');
    expect(mocks.registerOllama).toHaveBeenCalledWith(expect.objectContaining({
      service_url: serviceUrl,
      endpoint_model_id: models[0],
    }));
    expect(mocks.loadModels).toHaveBeenCalledOnce();
    expect(urlField.value).toBe(serviceUrl);
    expect(form.querySelector('.settings-row-error')).toBeNull();
    expect(mocks.listModels).toHaveBeenCalledTimes(2);
    expect(trigger.textContent).toContain('settings.addModel.ollama.model.placeholder');

    trigger.click();
    await nextTick();
    const choices = Array.from(document.querySelectorAll('.select-option'), candidate => candidate.textContent?.trim());
    expect(choices).toEqual(expect.arrayContaining(models));
  });

  it('Ollama 已保存但目录同步失败时，提示只重试同步', async () => {
    const form = await openLocalOllama();
    const trigger = form.querySelector<HTMLButtonElement>('.add-model-select-control .select-trigger');
    const submit = form.querySelector<HTMLButtonElement>('.add-model-submit button');
    if (!trigger || !submit) throw new Error('Local Ollama form controls not found');
    await selectOllamaModel(trigger, 'qwen3:8b');
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mocks.loadModels.mockRejectedValueOnce(new Error('Catalog unavailable'));
      submit.click();
      await vi.waitFor(() => {
        expect(form.textContent).toContain('settings.addModel.ollama.savedSyncFailed');
      });
      expect(mocks.registerOllama).toHaveBeenCalledOnce();
      expect(submit.disabled).toBe(true);
      const retry = form.querySelector<HTMLButtonElement>('.add-model-sync-retry');
      if (!retry) throw new Error('Catalog synchronization retry not found');
      expect(retry.textContent?.trim()).toBe('settings.addModel.ollama.retrySync');

      retry.click();
      await vi.waitFor(() => {
        expect(submit.textContent?.trim()).toBe('settings.addModel.submit.success');
      });
      expect(form.textContent).not.toContain('settings.addModel.ollama.savedSyncFailed');
      expect(mocks.loadModels).toHaveBeenCalledTimes(2);
      expect(mocks.loadModelPicker).toHaveBeenCalledTimes(2);
      expect(mocks.registerOllama).toHaveBeenCalledOnce();
      expect(mocks.listModels).toHaveBeenCalledOnce();
      expect(logError).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      logError.mockRestore();
    }
  });

  it('缺嵌入模型的引导直达自定义 API 嵌入表单；返回后再进自定义仍从对话模型开始', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    openEmbeddingModelRegistration();
    expect(useUIStore().settingsModalVisible).toBe(true);
    expect(useUIStore().settingsInitialTabId).toBe('model');

    app = createApp(ModelRegistrationSettingsPage);
    app.use(pinia);
    app.mount(container);
    await flushUi();

    const modelKindTrigger = (): HTMLButtonElement | null | undefined =>
      Array.from(container.querySelectorAll('.settings-row'))
        .find(row => row.textContent?.includes('settings.addModel.modelKind.label'))
        ?.querySelector<HTMLButtonElement>('.select-trigger');
    expect(container.querySelector('.model-registration-quick-options')).toBeNull();
    expect(providerTrigger(container).textContent).toContain(
      'settings.addModel.provider.customOption'
    );
    expect(modelKindTrigger()?.textContent).toContain('settings.addModel.modelKind.embedding');
    expect(container.querySelector('[data-registration-kind="custom-capability"]')).not.toBeNull();

    container.querySelector<HTMLButtonElement>('.model-registration-back-button')?.click();
    await flushUi();
    await selectQuickOption(container, 'settings.addModel.quick.customApi');
    expect(modelKindTrigger()?.textContent).toContain('settings.addModel.modelKind.chat');
    expect(container.querySelector('[data-registration-kind="custom-provider"]')).not.toBeNull();
  });

  it('设置页手动打开“添加模型”时不受上一次引导影响，仍显示首屏入口', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    openEmbeddingModelRegistration();
    app = createApp(ModelRegistrationSettingsPage);
    app.use(pinia);
    app.mount(container);
    await flushUi();
    app.unmount();

    app = createApp(ModelRegistrationSettingsPage);
    app.use(pinia);
    app.mount(container);
    await flushUi();
    expect(container.querySelector('.model-registration-quick-options')).not.toBeNull();
  });

  it('自定义 Provider 内部仍单独选择兼容格式', async () => {
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();

    await selectQuickOption(container, 'settings.addModel.quick.customApi');

    const compatibilityRow = Array.from(container.querySelectorAll('.settings-row')).find(row =>
      row.textContent?.includes('settings.addModel.compatibility.label')
    );
    const trigger = compatibilityRow?.querySelector<HTMLButtonElement>('.select-trigger');
    expect(trigger?.textContent).toContain('settings.addModel.compatibility.openaiCompatible');

    trigger?.click();
    await nextTick();

    const optionTexts = Array.from(document.querySelectorAll('.select-option'))
      .map(option => option.textContent?.trim())
      .filter(text => text?.startsWith('settings.addModel.compatibility.'));
    expect(optionTexts).toEqual([
      'settings.addModel.compatibility.openaiCompatible',
      'settings.addModel.compatibility.openaiResponses',
      'settings.addModel.compatibility.anthropicCompatible',
    ]);
  });

  it.each([
    { name: '部分关闭', enabled: [true, false] },
    { name: '全部关闭', enabled: [false, false] },
  ])('自定义 Provider $name 后提交实际选择，再刷新模型事实源', async ({ enabled }) => {
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();

    await selectQuickOption(container, 'settings.addModel.quick.customApi');

    setInputValue(container, 'settings.addModel.apiUrl.placeholder', 'http://gateway.intranet/v1');
    await flushUi();

    mocks.discoverModels.mockResolvedValue({
      models: [
        {
          id: 'gpt-test',
          name: 'GPT Test',
          context_window_tokens: 128000,
          max_output_tokens: 4096,
          supports_image_input: false,
        },
        {
          id: 'gpt-hidden',
          name: 'GPT Hidden',
          context_window_tokens: 64000,
          max_output_tokens: 4096,
          supports_image_input: false,
        },
      ],
    });

    const discoverButton = container.querySelector<HTMLButtonElement>(
      '[data-registration-kind="custom-provider"] .add-model-discover-button'
    );
    if (!discoverButton) throw new Error('Custom Provider discover button not found');
    discoverButton.click();
    await flushUi();

    await vi.waitFor(() => {
      expect(mocks.discoverModels).toHaveBeenCalled();
    });
    await flushUi();

    const switches = Array.from(
      container.querySelectorAll<HTMLInputElement>(
        '.custom-discovered-models-list input[type="checkbox"]'
      )
    );
    expect(switches).toHaveLength(enabled.length);
    for (const [index, toggle] of switches.entries()) {
      if (!enabled[index]) toggle.click();
    }
    await flushUi();
    expect(switches.map(toggle => toggle.checked)).toEqual(enabled);

    const submitButton = container.querySelector<HTMLButtonElement>(
      '[data-registration-kind="custom-provider"] .add-model-submit .linnya-ui-button--tint'
    );
    if (!submitButton) throw new Error('Custom Provider submit button not found');
    submitButton.click();

    await vi.waitFor(() => {
      expect(mocks.loadModels).toHaveBeenCalledOnce();
    });
    expect(mocks.loadModelPicker).toHaveBeenCalledOnce();
    expect(mocks.registerCustomApi).toHaveBeenCalledWith(
      expect.objectContaining({
        base_url: 'http://gateway.intranet/v1',
        models: expect.arrayContaining([
          expect.objectContaining({
            endpoint_model_id: 'gpt-test',
            picker_enabled: enabled[0],
          }),
          expect.objectContaining({
            endpoint_model_id: 'gpt-hidden',
            picker_enabled: enabled[1],
          }),
        ]),
      })
    );
  });
  it('自定义 Provider 的地址无效时，错误挂在 API 地址字段上，而不是“获取可用模型”旁', async () => {
    // 其他用例里的发现调用会留在共享 mock 上，这里只看本用例是否发起了请求。
    mocks.discoverModels.mockClear();
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();

    await selectQuickOption(container, 'settings.addModel.quick.customApi');
    setInputValue(container, 'settings.addModel.apiUrl.placeholder', 'not a url');
    await flushUi();

    const form = container.querySelector('[data-registration-kind="custom-provider"]');
    const discoverButton = form?.querySelector<HTMLButtonElement>('.add-model-discover-button');
    if (!form || !discoverButton) throw new Error('Custom Provider form not found');
    const rowOf = (label: string) =>
      Array.from(form.querySelectorAll('.settings-row')).find(row =>
        row.querySelector('.settings-row-label')?.textContent?.includes(label)
      );
    const urlRow = rowOf('settings.addModel.apiUrl.label');
    const compatibilityRow = rowOf('settings.addModel.compatibility.label');
    expect(urlRow?.querySelector('.settings-row-error')?.textContent).toContain(
      'settings.addModel.error.apiUrlInvalid'
    );
    expect(urlRow?.querySelector('input')?.getAttribute('aria-invalid')).toBe('true');
    expect(compatibilityRow?.textContent).not.toContain('settings.addModel.error.apiUrlInvalid');
    expect(discoverButton.disabled).toBe(true);
    discoverButton.click();
    await flushUi();
    expect(mocks.discoverModels).not.toHaveBeenCalled();

    // 用户改地址后，旧错误立即消失、按钮恢复可用，不等下一次获取。
    setInputValue(container, 'settings.addModel.apiUrl.placeholder', 'http://gateway.intranet/v1');
    await flushUi();
    expect(rowOf('settings.addModel.apiUrl.label')?.querySelector('.settings-row-error')).toBeNull();
    expect(
      rowOf('settings.addModel.apiUrl.label')?.querySelector('input')?.getAttribute('aria-invalid')
    ).toBeNull();
    expect(discoverButton.disabled).toBe(false);
  });

  it('接入 OpenAI 时 Key 为空，错误挂在 API Key 字段上，不出现在“添加”按钮旁', async () => {
    app = createApp(ModelRegistrationSettingsPage);
    app.use(createPinia());
    app.mount(container);
    await flushUi();

    await selectQuickOption(container, 'OpenAI');
    await selectConnection(container, 'OpenAI API');

    const form = container.querySelector('[data-registration-kind="direct-provider"]');
    const submitButton = form?.querySelector<HTMLButtonElement>(
      '.add-model-submit .linnya-ui-button--tint'
    );
    if (!form || !submitButton) throw new Error('Direct Provider form not found');
    submitButton.click();
    await flushUi();

    const keyRow = form.querySelector('.settings-row');
    expect(keyRow?.querySelector('.settings-row-error')?.textContent).toContain(
      'settings.addModel.error.apiKeyRequired'
    );
    expect(keyRow?.querySelector('input')?.getAttribute('aria-invalid')).toBe('true');
    expect(form.querySelector('.add-model-submit .settings-feedback')).toBeNull();

    // 开始输入后错误清除。
    setInputValue(container, 'settings.addModel.apiKey.placeholder', 'sk-test');
    await flushUi();
    expect(form.querySelector('.settings-row-error')).toBeNull();
  });
});
