// @vitest-environment jsdom
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ParsingSettingsTab from './ParsingSettingsTab.vue';

// 知识库开关与全局模型选择是两份独立事实；这里分别控制，验证界面在两者不一致时提示用户
const kb = reactive({ id: 'kb', name: 'Research', enableGraphIndexing: false });
const models = vi.hoisted(() => ({
  graphExtraction: null as string | null,
  listeners: new Set<() => void>(),
  openModelConfiguration: vi.fn(),
}));
const notifications = vi.hoisted(() => ({ show: vi.fn() }));

vi.mock('../runtime.js', () => ({ useKnowledgeBase: () => ({
  parsingSettings: { forceVisionMode: false },
  getKnowledgeBaseById: (id: string) => (id === kb.id ? kb : null),
  updateKbModelSettings: async (_id: string, settings: { enableGraphIndexing: boolean }) => {
    kb.enableGraphIndexing = settings.enableGraphIndexing;
  },
  updateParsingSettings: vi.fn(),
}) }));
vi.mock('@plugin/renderer/modelConfiguration', () => ({
  readAuxiliaryModelId: () => models.graphExtraction,
  subscribeModelConfigurationChanges: (listener: () => void) => {
    models.listeners.add(listener);
    return () => models.listeners.delete(listener);
  },
  openModelConfiguration: models.openModelConfiguration,
}));
vi.mock('@plugin/renderer/workspaceRuntime', () => ({ showWorkspaceNotification: notifications.show }));

let app: App | undefined;
let container: HTMLElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  app = createApp({ render: () => h(ParsingSettingsTab, { selectedKbId: 'kb' }) });
  app.use(createPinia());
  app.mount(container);
});
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = '';
  kb.enableGraphIndexing = false;
  models.graphExtraction = null;
  models.listeners.clear();
  vi.clearAllMocks();
});

function selectGraphExtractionModel(modelId: string): void {
  models.graphExtraction = modelId;
  for (const listener of models.listeners) listener();
}

async function toggleGraph(): Promise<void> {
  const toggle = container.querySelector<HTMLInputElement>('input[type="checkbox"][aria-label="知识图谱构建"]');
  if (!toggle) throw new Error('Graph switch missing');
  toggle.click();
  await nextTick();
  await nextTick();
}

const warning = () => container.querySelector('.parsing-option-warning');

it('没选图谱抽取模型时打开图谱：警告通知、开关下方提示与去选择入口；选好模型后提示消失', async () => {
  expect(warning()).toBeNull();

  await toggleGraph();

  expect(kb.enableGraphIndexing).toBe(true);
  expect(notifications.show).toHaveBeenCalledWith(expect.stringContaining('尚未选择图谱抽取模型'), 'warning');
  expect(warning()?.textContent).toContain('尚未选择图谱抽取模型');
  const choose = warning()?.querySelector('button');
  if (!choose) throw new Error('Choose model action missing');
  choose.click();
  expect(models.openModelConfiguration).toHaveBeenCalledExactlyOnceWith('knowledge_retrieval');

  selectGraphExtractionModel('graph-model');
  await nextTick();
  expect(warning()).toBeNull();
});

it('解析设置右上角的入口打开“文件识别”页：文档识别和图片识别用哪个模型在那里选', () => {
  const entry = Array.from(container.querySelectorAll('button')).find(
    item => item.textContent?.trim() === '文件识别设置'
  );
  if (!entry) throw new Error('File recognition entry missing');
  entry.click();
  expect(models.openModelConfiguration).toHaveBeenCalledExactlyOnceWith('file_recognition');
});

it('已选图谱抽取模型时打开图谱不重复提示；关闭图谱后不再提示缺模型', async () => {
  selectGraphExtractionModel('graph-model');
  await toggleGraph();
  expect(kb.enableGraphIndexing).toBe(true);
  expect(notifications.show).not.toHaveBeenCalled();
  expect(warning()).toBeNull();

  models.graphExtraction = null;
  for (const listener of models.listeners) listener();
  await nextTick();
  expect(warning()).not.toBeNull();

  await toggleGraph();
  expect(kb.enableGraphIndexing).toBe(false);
  expect(warning()).toBeNull();
});
