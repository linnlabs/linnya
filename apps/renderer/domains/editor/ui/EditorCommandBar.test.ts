// @vitest-environment jsdom
import { Editor, Node as TiptapNode } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Text from '@tiptap/extension-text';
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

  it('命令条标题下拉点击“正文”可将标题块转回正文并收起菜单', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);

    const TestDoc = Document.extend({ content: 'rootBlock+' });
    const TestRootBlock = TiptapNode.create({
      name: 'rootBlock',
      group: 'block',
      content: 'baseBlock | headingBlock',
      addAttributes: () => ({ id: { default: null } }),
      renderHTML: ({ node }) => ['div', { 'data-id': node.attrs.id }, 0],
    });
    const TestBaseBlock = TiptapNode.create({
      name: 'baseBlock',
      group: 'block',
      content: 'text*',
      addAttributes: () => ({ id: { default: null } }),
      renderHTML: () => ['div', { class: 'base-block' }, 0],
    });
    const TestHeadingBlock = TiptapNode.create({
      name: 'headingBlock',
      group: 'block',
      content: 'text*',
      addAttributes: () => ({ id: { default: null }, level: { default: 1 }, placeholder: { default: '' } }),
      renderHTML: ({ node }) => [`h${node.attrs.level}`, { class: 'heading-block' }, 0],
    });

    const editorHost = document.createElement('div');
    const barHost = document.createElement('div');
    document.body.append(editorHost, barHost);

    const editor = new Editor({
      element: editorHost,
      extensions: [TestDoc, TestRootBlock, TestBaseBlock, TestHeadingBlock, Text],
      content: {
        type: 'doc',
        content: [
          {
            type: 'rootBlock',
            attrs: { id: 'rb-cmd-h6' },
            content: [{ type: 'headingBlock', attrs: { id: 'hb-cmd', level: 6 }, content: [{ type: 'text', text: '标题正文转换' }] }],
          },
        ],
      },
      editorProps: { handleScrollToSelection: () => true },
    });
    editor.commands.setTextSelection(3);
    currentEditor = editor;

    const barApp = createApp({ render: () => h(EditorCommandBar) });
    barApp.use(pinia);
    barApp.mount(barHost);

    cleanup = () => {
      barApp.unmount();
      editor.destroy();
      editorHost.remove();
      barHost.remove();
    };

    const headingBtn = barHost.querySelector('button[aria-label="标题级别"]');
    if (!(headingBtn instanceof HTMLButtonElement)) throw new Error('Missing command bar heading button');
    headingBtn.click();
    await nextTick();
    await nextTick();

    const menuId = headingBtn.getAttribute('aria-controls');
    const menuLayer = menuId ? document.getElementById(menuId) : null;
    const paragraphOption = Array.from(menuLayer?.querySelectorAll('[role="menuitem"]') ?? [])
      .find((el) => el.textContent?.trim() === '正文');
    expect(paragraphOption).toBeInstanceOf(HTMLButtonElement);

    (paragraphOption as HTMLButtonElement).click();
    await nextTick();
    await nextTick();

    expect(headingBtn.getAttribute('aria-expanded')).toBe('false');
    expect(editor.isActive('headingBlock')).toBe(false);
    expect(editor.isActive('baseBlock')).toBe(true);
  });
});
