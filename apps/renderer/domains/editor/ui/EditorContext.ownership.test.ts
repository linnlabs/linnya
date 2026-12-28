// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { createApp } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { registerBlockRefSnapshot } from '@/shared/block-references/orchestration/registerBlockRefSnapshot';
import { useFileStore } from '@/app/active-document';
import { useUIStore } from '../../../shared/stores/ui';
import { requestSave } from '../../workspace/services/file-manager/index';
import EditorContext from './EditorContext.vue';

vi.hoisted(() => {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} });
});
vi.mock('@/shared/block-references/orchestration/registerBlockRefSnapshot', () => ({
  registerBlockRefSnapshot: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/shared/services/markdownService', () => ({
  parseMarkdown: vi.fn(),
  parseMarkdownToBlocksByStreaming: vi.fn(),
}));
vi.mock('../../workspace/services/file-manager/index', () => ({ requestSave: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('旧文档卸载保存晚于新编辑器挂载时，新编辑器仍能输入并正常关闭', async () => {
  vi.stubGlobal('ResizeObserver', class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  });
  const pinia = createPinia();
  setActivePinia(pinia);
  const ui = useUIStore();
  const files = useFileStore();
  let completeSave: ((saved: boolean) => void) | undefined;
  vi.mocked(requestSave).mockImplementationOnce(() => new Promise<boolean>(resolve => {
    completeSave = resolve;
  }));

  function mount() {
    const app = createApp(EditorContext);
    app.use(pinia);
    app.mount(document.createElement('div'));
    return app;
  }

  const first = mount();
  await vi.waitFor(() => expect(ui.getEditor()).toBeTruthy());
  const old = ui.getEditor();
  files.setFilePath('first', '第一篇.md');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  old?.commands.insertContent('第一篇正文');
  files.setDirty(true);
  first.unmount();
  expect(requestSave).toHaveBeenCalledWith('view-switch');
  expect(old?.isDestroyed).toBe(false);

  files.setDirty(false);
  files.setFilePath('second', '第二篇.md');
  // 卸载后的容器不能拦截下一页的快捷键，也不能将旧块写入当前文档的引用快照。
  const shortcut = new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, cancelable: true });
  document.dispatchEvent(shortcut);
  expect(shortcut.defaultPrevented).toBe(false);
  await vi.runOnlyPendingTimersAsync();
  vi.useRealTimers();
  expect(registerBlockRefSnapshot).not.toHaveBeenCalledWith('second', expect.anything());
  const second = mount();
  try {
    await vi.waitFor(() => expect(ui.getEditor()).not.toBe(old));
    const current = ui.getEditor();
    if (!current) throw new Error('新编辑器尚未发布');
    completeSave?.(true);
    await vi.waitFor(() => expect(old?.isDestroyed).toBe(true));
    expect(ui.getEditor() === current).toBe(true);
    expect(current.commands.insertContent('继续校对')).toBe(true);
    expect(current.state.doc.textContent).toContain('继续校对');
  } finally {
    files.setDirty(false);
    second.unmount();
  }
  expect(ui.getEditor()).toBeNull();
});
