// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, ref } from 'vue';

vi.hoisted(() => {
  if (typeof window !== 'undefined' && !('electronAPI' in window)) {
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} });
  }
});

vi.mock('@/shared/services/markdownService', () => ({
  parseMarkdown: vi.fn(),
  parseMarkdownToBlocksByStreaming: vi.fn(),
}));

import { commonProvider } from '../../features/blockActionMenu/providers/commonProvider';
import TextSelectionToolbar from '../../features/floating-toolbar/ui/TextSelectionToolbar.vue';
import { createEditor } from '../editorFactory';

const editors = [];

async function openEditor(blockId) {
  const requestAnnotation = vi.fn();
  const ready = Promise.withResolvers();
  const editor = createEditor({
    initialContent: {
      type: 'doc',
      content: [{ type: 'rootBlock', attrs: { id: blockId }, content: [{ type: 'baseBlock', content: [{ type: 'text', text: '海岸线' }] }] }],
    },
    fileStore: { currentFilePath: null, setDirty: vi.fn() },
    uiStore: { setEditorInstance: vi.fn() },
    annotationStoreInstance: ref(null),
    layoutManagerInstance: ref(null),
    cleanupBlockEventHandler: ref(null),
    handleCreateAnnotationRequest: requestAnnotation,
    onReadyCallback: ready.resolve,
    findReplaceStore: null,
  });
  editors.push(editor);
  await ready.promise;
  editor.commands.setTextSelection(3);
  return { editor, requestAnnotation };
}

async function chooseAddAnnotation(editor) {
  const rootBlockNode = editor.state.doc.firstChild;
  const context = {
    editor, rootBlockNode, rootBlockPos: 0,
    contentBlockNode: rootBlockNode.firstChild, contentBlockType: 'baseBlock', contentBlockPos: 1,
  };
  const item = (await commonProvider.getItems(context)).find(({ id }) => id === 'add-annotation');
  await item.action(context);
}

function pressShortcut(editor) {
  editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'm', code: 'KeyM', ctrlKey: true, altKey: true, bubbles: true, cancelable: true,
  }));
}

// 工具条要用自己的 DOM 挂载，这里只点它的批注按钮。
async function clickToolbar(editor) {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h(TextSelectionToolbar, { editor }) });
  app.use(createPinia());
  app.mount(host);
  [...host.querySelectorAll('button')].find(button => button.textContent.trim() === '批注').click();
  app.unmount();
  host.remove();
}

describe('从段落菜单、快捷键和选中工具条请求批注', () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => {
    for (const editor of editors.splice(0)) editor.destroy();
  });

  it.each([
    ['段落菜单', chooseAddAnnotation],
    ['快捷键', pressShortcut],
  ])('%s把请求交给操作所在的 Editor，不会落到后打开的另一个 Editor', async (_name, request) => {
    const first = await openEditor('block-first');
    const second = await openEditor('block-second');

    await request(first.editor);
    expect(first.requestAnnotation.mock.calls).toEqual([[{ blockId: 'block-first' }]]);
    expect(second.requestAnnotation).not.toHaveBeenCalled();

    await request(second.editor);
    expect(second.requestAnnotation.mock.calls).toEqual([[{ blockId: 'block-second' }]]);
    expect(first.requestAnnotation).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['选中工具条', clickToolbar],
    ['快捷键', pressShortcut],
  ])('选中文字后从%s请求，只批注选中的几个字；段落菜单始终批注整段', async (_name, request) => {
    const { editor, requestAnnotation } = await openEditor('block');
    editor.commands.setTextSelection({ from: 3, to: 5 });
    await request(editor);
    expect(requestAnnotation).toHaveBeenLastCalledWith({
      blockId: 'block', quote: { start: 1, text: '岸线', before: '海', after: '' },
    });
    await chooseAddAnnotation(editor);
    expect(requestAnnotation).toHaveBeenLastCalledWith({ blockId: 'block' });
  });
});
