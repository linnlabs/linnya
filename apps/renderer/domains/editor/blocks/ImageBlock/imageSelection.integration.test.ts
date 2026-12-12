// @vitest-environment jsdom
import type { JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { Editor, EditorContent } from '@tiptap/vue-3';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, ref } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: {} }));
vi.mock('@/shared/services/markdownService', () => ({ parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn() }));

import { getAllExtensions } from '../../core/extensionRegistry';

const image: JSONContent = {
  type: 'rootBlock', attrs: { id: 'root-image' },
  content: [{ type: 'imageBlock', attrs: { id: 'image', alt: '图片' } }],
};
const paragraph: JSONContent = {
  type: 'rootBlock', attrs: { id: 'root-paragraph' },
  content: [{ type: 'baseBlock', content: [{ type: 'text', text: '段落' }] }],
};

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.unstubAllGlobals();
});

async function openDocument(blocks: JSONContent[]) {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  const pinia = createPinia();
  setActivePinia(pinia);
  const editor = new Editor({
    extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }),
    content: { type: 'doc', content: blocks },
  });
  const host = document.createElement('div');
  const outside = document.createElement('input');
  document.body.append(host, outside);
  const app = createApp({ render: () => h(EditorContent, { editor }) }).use(pinia);
  app.mount(host);
  dispose = () => { app.unmount(); editor.destroy(); host.remove(); outside.remove(); };
  await nextTick();
  const figure = host.querySelector('.image-block-vue-node-view');
  const img = figure?.querySelector('img');
  if (!figure || !img) throw new Error('缺少图片节点视图');
  editor.view.focus();
  img.click();
  await nextTick();
  expect(editor.state.selection).toBeInstanceOf(NodeSelection);
  expect(figure.classList.contains('is-selected')).toBe(true);

  const clickOutside = async () => {
    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    outside.focus();
    await nextTick();
    expect(document.activeElement).toBe(outside);
  };
  return { editor, figure, clickOutside };
}

it.each([
  { name: '首块是图片', blocks: [image, paragraph], paragraphIndex: 1 },
  { name: '首块是段落', blocks: [paragraph, image], paragraphIndex: 0 },
])('$name 时点击外部输入框，取消图片选择并将光标留在相邻段落', async ({ blocks, paragraphIndex }) => {
  const { editor, figure, clickOutside } = await openDocument(blocks);
  const { doc } = editor.state;
  await clickOutside();

  const { selection } = editor.state;
  expect(selection).toBeInstanceOf(TextSelection);
  expect(selection.empty).toBe(true);
  expect(selection.$from.node(1)).toBe(doc.child(paragraphIndex));
  expect(selection.$from.parentOffset).toBe(paragraphIndex === 1 ? 0 : doc.child(0).textContent.length);
  expect(figure.classList.contains('is-selected')).toBe(false);
  expect(editor.state.doc).toBe(doc);
});

it('整篇只有图片时，点击外部也能离开编辑器，保留正文和合法选区', async () => {
  const { editor, clickOutside } = await openDocument([image]);
  const { doc, selection } = editor.state;
  await clickOutside();

  expect(editor.view.hasFocus()).toBe(false);
  expect(editor.state.selection.eq(selection)).toBe(true);
  expect(editor.state.doc).toBe(doc);
});
