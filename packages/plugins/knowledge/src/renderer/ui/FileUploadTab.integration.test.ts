// @vitest-environment jsdom
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FileUploadTab from './FileUploadTab.vue';

// 嵌入模型选择来自 Host，不是响应式数据；这里模拟“用户去设置里添加完模型后 Host 发变更通知”。
const models = vi.hoisted(() => ({
  embedding: null as string | null,
  listeners: new Set<() => void>(),
  openEmbeddingModelRegistration: vi.fn(),
}));

vi.mock('../runtime.js', () => ({ useKnowledgeBase: () => reactive({
  uploadTasks: new Map(),
  parsingSettings: { forceVisionMode: false },
  getKnowledgeBaseById: () => ({ id: 'kb', name: 'Research', enableGraphIndexing: false }),
  setCurrentKnowledgeBase: vi.fn(),
  addFilesToQueue: vi.fn(),
  startParsing: vi.fn(),
}) }));
vi.mock('@plugin/renderer/modelConfiguration', () => ({
  readPurposeModelId: (purpose: string) => (purpose === 'embedding' ? models.embedding : null),
  readAuxiliaryModelId: () => null,
  subscribeModelConfigurationChanges: (listener: () => void) => {
    models.listeners.add(listener);
    return () => models.listeners.delete(listener);
  },
  openModelConfiguration: vi.fn(),
  openEmbeddingModelRegistration: models.openEmbeddingModelRegistration,
}));
vi.mock('@plugin/renderer/workspaceRuntime', () => ({ showWorkspaceNotification: vi.fn() }));

let app: App | undefined;
let container: HTMLElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = '';
  models.embedding = null;
  models.listeners.clear();
  vi.clearAllMocks();
});

function mount(): void {
  app = createApp({ render: () => h(FileUploadTab, { selectedKbId: 'kb' }) });
  app.use(createPinia());
  app.mount(container);
}

const setupButton = () => container.querySelector<HTMLButtonElement>('button.upload-drop-zone--setup');

it('没有嵌入模型时上传区换成添加入口，点击直达添加嵌入模型；添加后恢复选择文件', async () => {
  mount();

  expect(setupButton()?.textContent).toContain('添加嵌入模型以上传文件');
  expect(container.textContent).not.toContain('拖拽文件或文件夹到此区域');
  setupButton()?.click();
  expect(models.openEmbeddingModelRegistration).toHaveBeenCalledTimes(1);

  models.embedding = 'embedding-model';
  for (const listener of models.listeners) listener();
  await nextTick();

  expect(setupButton()).toBeNull();
  expect(container.textContent).toContain('拖拽文件或文件夹到此区域');
});

it('已有嵌入模型时照常显示拖拽上传区', () => {
  models.embedding = 'embedding-model';
  mount();

  expect(setupButton()).toBeNull();
  expect(container.querySelector('.upload-drop-zone')?.textContent).toContain('拖拽文件或文件夹到此区域');
});
