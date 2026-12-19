// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorContent } from '@tiptap/vue-3';
import { Extension } from '@tiptap/core';
import { useConversationState } from '../../store/conversationState';
import { useAssistantStore } from '../../store/assistantStore';
import { useComposerEditor } from './orchestration/useComposerEditor';

const SuggestionStub = Extension.create({ name: 'composerDraftSwitchSuggestionStub' });

describe('composer editor draft switching', () => {
  let unmount: (() => void) | undefined;
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
  });

  afterEach(() => {
    unmount?.();
    unmount = undefined;
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  function mountEditor(activeConversationId: 'conversation-a' | 'conversation-b') {
    const state = useConversationState();
    const assistantStore = useAssistantStore();
    state.createConversation({ id: 'conversation-a', title: 'A' });
    state.createConversation({ id: 'conversation-b', title: 'B' });
    state.setActiveConversation(activeConversationId);

    let editorApi: ReturnType<typeof useComposerEditor> | undefined;
    const host = defineComponent({
      setup() {
        editorApi = useComposerEditor({
          isDisabled: ref(false),
          isStreaming: ref(false),
          placeholder: ref(''),
          suggestionExtension: SuggestionStub,
          isSuggestionOpen: () => false,
          onSubmit: () => {},
          onPaste: () => false,
          onTextChange: () => {},
        });
        return () => h('div', editorApi?.editor.value
          ? h(EditorContent, { editor: editorApi.editor.value })
          : []);
      },
    });
    const container = document.createElement('div');
    document.body.append(container);
    const app = createApp(host);
    app.use(pinia);
    app.mount(container);
    unmount = () => {
      app.unmount();
      container.remove();
    };
    return {
      state,
      assistantStore,
      container,
      readEditor: () => {
        const editor = editorApi?.editor.value;
        if (!editor) throw new Error('编辑器尚未创建');
        return editor;
      },
    };
  }

  it('切换对话后撤销不会把上一段对话的字带过来，切回来正文还在', async () => {
    const { state, assistantStore, readEditor } = mountEditor('conversation-a');
    await nextTick();
    readEditor().commands.insertContent('A 的正文');
    state.setActiveConversation('conversation-b');
    await nextTick();
    expect(readEditor().getText()).toBe('');
    readEditor().commands.undo();
    await nextTick();
    expect(readEditor().getText()).toBe('');

    // 清空历史后仍能正常撤销本对话里的输入。
    readEditor().commands.insertContent('B 的正文');
    readEditor().commands.undo();
    await nextTick();
    expect(assistantStore.inputText).toBe('');

    state.setActiveConversation('conversation-a');
    await nextTick();
    expect(readEditor().getText()).toBe('A 的正文');
    readEditor().commands.undo();
    expect(readEditor().getText()).toBe('A 的正文');
  });
});
