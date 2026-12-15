// @vitest-environment jsdom
import { Editor, EditorContent } from '@tiptap/vue-3';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, ref } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: {} }));
vi.mock('@/shared/services/markdownService', () => ({ parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn() }));

import { getAllExtensions } from '../../core/extensionRegistry';
import { blockActionMenuService, openBlockActionMenuForRootBlockId } from '../../features/blockActionMenu';

let dispose: (() => void) | undefined;
afterEach(() => {
  blockActionMenuService.close();
  dispose?.();
  dispose = undefined;
  vi.unstubAllGlobals();
});

it('尺寸草稿面板打开时再打开块菜单，面板收起且图片尺寸不变', async () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  setActivePinia(createPinia());
  const editor = new Editor({
    extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }),
    content: {
      type: 'doc',
      content: [{
        type: 'rootBlock', attrs: { id: 'root-image' },
        content: [{ type: 'imageBlock', attrs: { id: 'image', alt: '图片' } }],
      }],
    },
  });
  const host = document.createElement('div');
  const anchor = document.createElement('button');
  document.body.append(host, anchor);
  const app = createApp({ render: () => h(EditorContent, { editor }) });
  app.mount(host);
  dispose = () => { app.unmount(); editor.destroy(); host.remove(); anchor.remove(); };
  await nextTick();

  const resizeButton = [...host.querySelectorAll<HTMLButtonElement>('.image-block-controls button')]
    .find(button => /尺寸|resize/i.test(button.getAttribute('aria-label') ?? ''));
  if (!resizeButton) throw new Error('缺少调整尺寸按钮');
  resizeButton.click();
  await vi.waitFor(() => expect(document.querySelector('.image-resize-panel')).not.toBeNull());
  const { doc } = editor.state;

  const opened = await openBlockActionMenuForRootBlockId({
    editor, rootBlockId: 'root-image', anchorElement: anchor, mode: 'open',
  });
  expect(opened).toMatchObject({ ok: true, action: 'opened' });

  await vi.waitFor(() => expect(document.querySelector('.image-resize-panel')).toBeNull());
  expect(editor.state.doc).toBe(doc);
});
