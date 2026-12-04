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

import { useEditorDocumentSettingsStore } from '../../features/DocumentSettings';
import { createEditor } from '../editorFactory';

function createTestEditor() {
  const fileStore = {
    currentFilePath: null,
    setDirty: vi.fn(),
  };
  const uiStore = {
    setEditorInstance: vi.fn(),
  };
  const notificationStore = {
    show: vi.fn(),
  };
  return createEditor({
    initialContent: {
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'b-destroy-1' },
          content: [{ type: 'baseBlock', content: [{ type: 'text', text: 'hello' }] }],
        },
      ],
    },
    fileStore,
    uiStore,
    notificationStore,
    annotationStoreInstance: ref(null),
    layoutManagerInstance: ref(null),
    cleanupBlockEventHandler: ref(null),
    handleCreateAnnotationWithContent: vi.fn(),
    onReadyCallback: vi.fn(),
    findReplaceStore: null,
  });
}

describe('editorFactory onDestroy cleanup', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete window.__TIPTAP_EDITOR__;
  });

  it('invokes _tableBlockCleanup, cancels pending charCountTimer, and clears window.__TIPTAP_EDITOR__ without throwing', () => {
    vi.useFakeTimers();
    const editor = createTestEditor();
    const settings = useEditorDocumentSettingsStore();
    const setCharacterCountSpy = vi.spyOn(settings, 'setCharacterCount');

    const tableCleanup = vi.fn();
    editor._tableBlockCleanup = tableCleanup;
    expect(window.__TIPTAP_EDITOR__).toBe(editor);

    // 触发一次文档变更以调度防抖 charCountTimer，随后立即销毁
    editor.commands.insertContent(' world');
    setCharacterCountSpy.mockClear();

    expect(() => editor.destroy()).not.toThrow();
    expect(tableCleanup).toHaveBeenCalledTimes(1);
    expect(editor._tableBlockCleanup).toBeNull();
    expect(window.__TIPTAP_EDITOR__).toBeNull();

    vi.advanceTimersByTime(1000);
    expect(setCharacterCountSpy).not.toHaveBeenCalled();
  });

  it('does not clobber window.__TIPTAP_EDITOR__ when a newer editor replaced it', () => {
    const first = createTestEditor();
    const second = createTestEditor();
    expect(window.__TIPTAP_EDITOR__).toBe(second);

    expect(() => first.destroy()).not.toThrow();
    expect(window.__TIPTAP_EDITOR__).toBe(second);

    expect(() => second.destroy()).not.toThrow();
    expect(window.__TIPTAP_EDITOR__).toBeNull();
  });
});
