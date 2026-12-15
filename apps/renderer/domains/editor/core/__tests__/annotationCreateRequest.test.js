// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';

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
    notificationStore: { show: vi.fn() },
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

describe('从段落菜单和快捷键请求批注', () => {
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
    expect(first.requestAnnotation.mock.calls).toEqual([['block-first']]);
    expect(second.requestAnnotation).not.toHaveBeenCalled();

    await request(second.editor);
    expect(second.requestAnnotation.mock.calls).toEqual([['block-second']]);
    expect(first.requestAnnotation).toHaveBeenCalledTimes(1);
  });
});
