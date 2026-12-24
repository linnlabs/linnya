// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, type App, type Component } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelPickerSnapshot } from '@app/schemas/model-picker';
import {
  clearSettingsContributionsForTest,
  registerSettingsContribution,
} from '@/domains/settings/registry/settingsRegistry';
import SettingsModal from '@/domains/settings/ui/SettingsModal.vue';
import { useUIStore } from '@/shared/stores/ui';
import { useModelCatalogStore, type ModelCatalogItem } from '../features/model-catalog';
import { useModelPickerStore } from '../features/model-picker/store/modelPickerStore';
import { readEffectiveModelPurposeBinding } from '../features/purpose-model-bindings';
import { MODEL_SETTINGS_PAGE_IDS } from '../definitions/modelSettingsPages';
import { openModelAddition } from '../orchestration/openModelAddition';
import ChatModelsSettingsPage from '../ui/ChatModelsSettingsPage.vue';
import FileRecognitionSettingsPage from '../ui/FileRecognitionSettingsPage.vue';
import ImageGenerationSettingsPage from '../ui/ImageGenerationSettingsPage.vue';
import KnowledgeRetrievalSettingsPage from '../ui/KnowledgeRetrievalSettingsPage.vue';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn<(options: unknown) => Promise<boolean>>(),
  loadPicker: vi.fn<() => Promise<unknown>>(),
  loadCatalog: vi.fn<() => Promise<unknown>>(),
  registerCapability: vi.fn<(request: unknown, signal: AbortSignal) => Promise<unknown>>(),
  removeProvider: vi.fn<(name: string) => Promise<unknown>>(),
  activate: vi.fn<(providerId: string, modelId: string) => Promise<unknown>>(),
}));

vi.mock('@shared/composables/confirmDialog', () => ({ confirm: mocks.confirm }));
vi.mock('../features/model-picker/infrastructure/httpModelPickerGateway', () => ({
  httpModelPickerGateway: { load: mocks.loadPicker, activateProviderModel: mocks.activate },
}));
vi.mock('../features/model-catalog/infrastructure/httpModelCatalogGateway', () => ({
  httpModelCatalogGateway: { load: mocks.loadCatalog },
}));
vi.mock('../features/provider-catalog/infrastructure/httpProviderCatalogGateway', () => ({
  httpProviderCatalogGateway: { load: async () => ({ providers: [], total: 0 }) },
}));
vi.mock('../features/custom-model-registration/infrastructure/httpCustomCapabilityGateway', () => ({
  httpCustomCapabilityGateway: { register: mocks.registerCapability, test: vi.fn(), updateProvider: vi.fn() },
}));
vi.mock(
  '../features/custom-model-registration/infrastructure/httpCustomApiProviderRemovalGateway',
  () => ({ httpCustomApiProviderRemovalGateway: { removeProvider: mocks.removeProvider } })
);

type Group = NonNullable<ModelPickerSnapshot['custom_providers']>[number];

function model(id: string, capability: string): Group['models'][number] {
  return {
    materialized: true,
    model_config_id: id,
    display_name: id,
    picker_enabled: true,
    runtime_available: true,
    capabilities: [capability],
    image_input: false,
  };
}
function group(name: string, models: Group['models'], extra: Partial<Group> = {}): Group {
  return {
    provider_id: `custom:${name}`,
    provider_name: name,
    base_url: 'https://relay.test/v1',
    models,
    unadmitted_models: [],
    ...extra,
  };
}
function picker(groups: Group[], providers: ModelPickerSnapshot['providers'] = []): ModelPickerSnapshot {
  return { providers, custom_models: [], unassigned_unadmitted_models: [], custom_providers: groups };
}
function catalogOf(snapshot: ModelPickerSnapshot): { models: ModelCatalogItem[] } {
  return {
    models: (snapshot.custom_providers ?? []).flatMap(item =>
      item.models.map(({ model_config_id: id, capabilities }) => ({
        id,
        display_name: id,
        catalog_source: 'user',
        capabilities,
        ui_visibility: [],
      }))
    ),
  };
}

let app: App | undefined;
let container: HTMLDivElement;

function applySnapshot(snapshot: ModelPickerSnapshot): void {
  useModelPickerStore().replaceSnapshot(snapshot);
  useModelCatalogStore().replaceSnapshot(catalogOf(snapshot));
}
/** 与真实设置窗一致地装配：从壳层打开、切页和接收参数都走同一条路。 */
async function mountSettings(): Promise<void> {
  const pinia = createPinia();
  setActivePinia(pinia);
  clearSettingsContributionsForTest();
  const pages: ReadonlyArray<readonly [string, Component]> = [
    ['appearance', defineComponent({ render: () => h('p', '外观') })],
    [MODEL_SETTINGS_PAGE_IDS.chatModels, ChatModelsSettingsPage],
    [MODEL_SETTINGS_PAGE_IDS.imageGeneration, ImageGenerationSettingsPage],
    [MODEL_SETTINGS_PAGE_IDS.knowledgeRetrieval, KnowledgeRetrievalSettingsPage],
    [MODEL_SETTINGS_PAGE_IDS.fileRecognition, FileRecognitionSettingsPage],
  ];
  pages.forEach(([id, component], order) =>
    registerSettingsContribution({ id, title: id, group: 'models', order, component, headerMode: 'page' })
  );
  app = createApp(SettingsModal);
  app.use(pinia);
  app.mount(container);
  await flush();
}
async function flush(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  await nextTick();
}
async function openPage(id: string): Promise<void> {
  useUIStore().openSettingsModal(id);
  await flush();
}
const heading = () => container.querySelector('.settings-page-title')?.textContent?.trim();
const panel = () => container.querySelector('.settings-modal-panel-body');
const listedModels = () =>
  Array.from(container.querySelectorAll('.added-capability-models [data-model-id]'), row =>
    row.getAttribute('data-model-id')
  );
function button(label: string): HTMLButtonElement {
  const found = Array.from(panel()?.querySelectorAll('button') ?? []).find(
    item => item.textContent?.trim() === label || item.getAttribute('aria-label') === label
  );
  if (!found) throw new Error(`没有按钮：${label}`);
  return found;
}
async function click(label: string): Promise<void> {
  button(label).click();
  await flush();
}
async function fill(label: string, value: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`没有输入框：${label}`);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  container.remove();
  clearSettingsContributionsForTest();
});

const mixed = () =>
  picker([
    group('中转站', [
      model('chat-1', 'chat'),
      model('image-1', 'image_generation'),
      model('embed-1', 'embedding'),
    ]),
    group('文档服务', [model('ocr-1', 'document_ocr')], { capability_api_format: 'paddle_ocr_jobs' }),
  ]);

describe('每种模型一页', () => {
  it('混合分组里的模型各归各页，对话模型页不出现其他种类', async () => {
    await mountSettings();
    applySnapshot(mixed());
    await openPage(MODEL_SETTINGS_PAGE_IDS.imageGeneration);
    expect(listedModels()).toEqual(['image-1']);
    await openPage(MODEL_SETTINGS_PAGE_IDS.knowledgeRetrieval);
    expect(listedModels()).toEqual(['embed-1']);
    await openPage(MODEL_SETTINGS_PAGE_IDS.fileRecognition);
    expect(listedModels()).toEqual(['ocr-1']);

    await openPage(MODEL_SETTINGS_PAGE_IDS.chatModels);
    expect(panel()?.textContent).toContain('chat-1');
    expect(panel()?.textContent).not.toMatch(/image-1|embed-1|文档服务/);
  });

  it('删除混有其他种类的供应商时，确认框逐个写明会一并删除的模型', async () => {
    await mountSettings();
    applySnapshot(mixed());
    await openPage(MODEL_SETTINGS_PAGE_IDS.chatModels);
    mocks.confirm.mockResolvedValue(false);
    await click('删除供应商');
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: expect.stringContaining('3'),
        sections: [
          expect.objectContaining({
            title: expect.stringContaining('2'),
            items: ['image-1（图片生成）', 'embed-1（嵌入模型）'],
          }),
        ],
      })
    );
    expect(mocks.removeProvider).not.toHaveBeenCalled();
  });

  it('一个供应商都没有时，对话模型页直接显示供应商选择，且没有返回', async () => {
    await mountSettings();
    applySnapshot(picker([group('文档服务', [model('ocr-1', 'document_ocr')], { capability_api_format: 'paddle_ocr_jobs' })]));
    await openPage(MODEL_SETTINGS_PAGE_IDS.chatModels);
    expect(heading()).toBe('对话模型');
    expect(container.querySelector('.model-registration-quick-options')).not.toBeNull();
    expect(container.querySelector('.settings-page-back')).toBeNull();
  });

  it('没有已添加的模型时不显示空列表，选择框停用并说明原因', async () => {
    await mountSettings();
    applySnapshot(picker([]));
    await openPage(MODEL_SETTINGS_PAGE_IDS.imageGeneration);
    expect(container.querySelector('.settings-list')).toBeNull();
    expect(panel()?.textContent).toContain('尚未添加图片模型。');
    expect(container.querySelector<HTMLButtonElement>('.select-trigger')?.disabled).toBe(true);
  });
});

describe('添加与直达', () => {
  it('从图片生成页添加：表单不问类型，保存后回到列表并出现新模型', async () => {
    await mountSettings();
    applySnapshot(picker([]));
    await openPage(MODEL_SETTINGS_PAGE_IDS.imageGeneration);
    await click('添加图片模型');
    expect(heading()).toBe('添加图片模型');
    expect(panel()?.textContent).not.toMatch(/模型类型|供应商分组/);
    // 图片生成只有一种接口格式，没有选择的必要。
    expect(container.querySelector('.select-trigger')).toBeNull();

    const saved = picker([
      group('relay.test', [model('new-image', 'image_generation')], {
        capability_api_format: 'openai_images_generations',
      }),
    ]);
    mocks.registerCapability.mockResolvedValue({ model_id: 'new-image' });
    mocks.loadPicker.mockResolvedValue(saved);
    mocks.loadCatalog.mockResolvedValue(catalogOf(saved));
    await fill('API 地址', 'https://relay.test/v1');
    await fill('API Key', 'fixture-key');
    await fill('模型 ID', 'image-model');
    await click('添加');
    expect(mocks.registerCapability.mock.calls[0]?.[0]).toMatchObject({
      provider_name: 'relay.test · 图片生成',
    });
    expect(heading()).toBe('图片生成');
    expect(listedModels()).toEqual(['new-image']);
  });

  it('从文件识别页添加语音识别模型：缺 Key 不提交，保存后只列在语音识别里并成为转写使用的模型', async () => {
    await mountSettings();
    applySnapshot(picker([group('文档服务', [model('ocr-1', 'document_ocr')], { capability_api_format: 'paddle_ocr_jobs' })]));
    await openPage(MODEL_SETTINGS_PAGE_IDS.fileRecognition);
    expect(readEffectiveModelPurposeBinding('transcription')).toBeNull();
    await click('添加语音识别模型');
    await fill('API 地址', 'https://speech.test/v1');
    await fill('模型 ID', 'whisper-1');
    await click('添加');
    expect(mocks.registerCapability).not.toHaveBeenCalled();
    expect(panel()?.textContent).toContain('API Key 不能为空');

    const saved = picker([
      group('文档服务', [model('ocr-1', 'document_ocr')], { capability_api_format: 'paddle_ocr_jobs' }),
      group('speech.test', [model('speech-1', 'audio_transcription')], {
        capability_api_format: 'openai_audio_transcriptions',
      }),
    ]);
    mocks.registerCapability.mockResolvedValue({ model_id: 'speech-1' });
    mocks.loadPicker.mockResolvedValue(saved);
    mocks.loadCatalog.mockResolvedValue(catalogOf(saved));
    await fill('API Key', 'fixture-key');
    await click('添加');
    expect(mocks.registerCapability.mock.calls[0]?.[0]).toMatchObject({
      api_format: 'openai_audio_transcriptions',
      base_url: 'https://speech.test/v1',
    });
    expect(heading()).toBe('文件识别');
    expect(listedModels()).toEqual(['ocr-1', 'speech-1']);
    expect(readEffectiveModelPurposeBinding('transcription')).toBe('speech-1');
  });

  it('直达嵌入模型的添加表单；设置窗已打开、用户已翻走或正在添加别的种类时同样生效', async () => {
    await mountSettings();
    applySnapshot(picker([]));
    openModelAddition('embedding');
    await flush();
    expect(heading()).toBe('添加嵌入模型');

    await click('知识库检索');
    expect(heading()).toBe('知识库检索');
    await click('添加重排模型');
    openModelAddition('embedding');
    await flush();
    expect(heading()).toBe('添加嵌入模型');

    openModelAddition('image_generation');
    await flush();
    expect(heading()).toBe('添加图片模型');
  });

  it('添加到一半切到别的页再回来，回到列表，不带着上次的错误', async () => {
    await mountSettings();
    applySnapshot(picker([]));
    openModelAddition('embedding');
    await flush();
    await click('添加');
    expect(container.querySelector('.settings-row-error')).not.toBeNull();
    container.querySelector<HTMLButtonElement>('[data-tab-id="appearance"]')?.click();
    await flush();
    container
      .querySelector<HTMLButtonElement>(`[data-tab-id="${MODEL_SETTINGS_PAGE_IDS.knowledgeRetrieval}"]`)
      ?.click();
    await flush();
    expect(heading()).toBe('知识库检索');
    await click('添加嵌入模型');
    expect(container.querySelector('.settings-row-error')).toBeNull();
  });

  it('供应商自带的图片模型可以直接添加，不填表单', async () => {
    const google = (materialized: boolean): ModelPickerSnapshot['providers'][number] => ({
      configured_provider_id: 'configured-google',
      provider_definition_id: 'google',
      provider_connection_definition_id: 'google',
      display_name: 'Google',
      connection_display_name: 'Google',
      can_refresh_models: true,
      credential_kind: 'api_key',
      kind: 'direct',
      picker_enabled: true,
      credential_available: true,
      unadmitted_models: [],
      models: [
        materialized
          ? { ...model('google-image', 'image_generation'), provider_model_id: 'image-pro' }
          : {
              materialized: false,
              provider_model_id: 'image-pro',
              display_name: 'Image Pro',
              picker_enabled: false,
              runtime_available: false,
              capabilities: ['image_generation'],
              image_input: false,
            },
      ],
    });
    await mountSettings();
    applySnapshot(picker([], [google(false)]));
    await openPage(MODEL_SETTINGS_PAGE_IDS.imageGeneration);
    expect(listedModels()).toEqual([]);
    mocks.activate.mockResolvedValue(picker([], [google(true)]));
    mocks.loadCatalog.mockResolvedValue({ models: [] });
    await click('添加');
    expect(mocks.activate).toHaveBeenCalledExactlyOnceWith('configured-google', 'image-pro');
    expect(listedModels()).toEqual(['google-image']);
  });
});
