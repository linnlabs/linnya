// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { useEditorDocumentSettingsStore } from '../features/DocumentSettings';
import EditorCommandBar from './EditorCommandBar.vue';
import EditorCommandBarToggle from './EditorCommandBarToggle.vue';

let currentEditor: Editor | null = null;

vi.mock('../../../shared/stores/ui', () => ({
  useUIStore: () => ({
    getEditor: () => currentEditor,
  }),
}));

vi.mock('@/app/notification', () => ({
  useNotificationStore: () => ({
    show: vi.fn(),
  }),
}));

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentEditor = null;
  localStorage.clear();
});

describe('EditorCommandBar & EditorCommandBarToggle (Option A)', () => {
  it('默认折叠底部命令条，可通过右下角开关展开并用命令条末尾按钮收起', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const settingsStore = useEditorDocumentSettingsStore();

    expect(settingsStore.menuBarVisible).toBe(false);

    const toggleHost = document.createElement('div');
    document.body.append(toggleHost);
    const toggleApp = createApp({ render: () => h(EditorCommandBarToggle) });
    toggleApp.use(pinia);
    toggleApp.mount(toggleHost);

    const editorHost = document.createElement('div');
    document.body.append(editorHost);
    const editor = new Editor({
      element: editorHost,
      extensions: [StarterKit],
      content: '<p>Hello Markdown</p>',
    });
    currentEditor = editor;

    const barHost = document.createElement('div');
    document.body.append(barHost);
    const barApp = createApp({ render: () => h(EditorCommandBar) });
    barApp.use(pinia);
    barApp.mount(barHost);

    cleanup = () => {
      toggleApp.unmount();
      barApp.unmount();
      editor.destroy();
      toggleHost.remove();
      editorHost.remove();
      barHost.remove();
    };

    const toggleBtn = toggleHost.querySelector('button.editor-command-bar-toggle');
    expect(toggleBtn).toBeInstanceOf(HTMLButtonElement);
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
    expect(toggleBtn?.getAttribute('data-linnya-tooltip')).toBe('展开格式栏');

    (toggleBtn as HTMLButtonElement).click();
    await nextTick();
    expect(settingsStore.menuBarVisible).toBe(true);

    const collapseBtn = barHost.querySelector('button[aria-label="收起格式栏"]');
    expect(collapseBtn).toBeInstanceOf(HTMLButtonElement);
    (collapseBtn as HTMLButtonElement).click();
    await nextTick();
    expect(settingsStore.menuBarVisible).toBe(false);
  });
});
