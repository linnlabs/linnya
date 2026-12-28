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

  it('带 @ Agent 节点的草稿切换对话再回来标签仍在，退格一次删掉整个标签，粘贴普通文字不变标签', async () => {
    const { state, assistantStore, readEditor } = mountEditor('conversation-a');
    await nextTick();
    readEditor().commands.insertContent([
      { type: 'agentMention', attrs: { agentId: 'custom:review', name: '审稿' } },
      { type: 'text', text: ' 看第二段' },
    ]);
    await nextTick();
    expect(assistantStore.inputText).toBe('@审稿 看第二段');
    expect(assistantStore.inputMentionedAgents).toEqual([{ agent_id: 'custom:review', name: '审稿' }]);

    // 切去别的对话再切回来，节点完整还原。
    state.setActiveConversation('conversation-b');
    await nextTick();
    expect(readEditor().getText()).toBe('');
    state.setActiveConversation('conversation-a');
    await nextTick();
    expect(readEditor().getText()).toBe('@审稿 看第二段');
    const jsonAfterSwitch = JSON.stringify(readEditor().getJSON());
    expect(jsonAfterSwitch).toContain('"type":"agentMention"');

    // 在标签后一次退格删掉整个原子节点。
    readEditor().commands.setContent({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{ type: 'agentMention', attrs: { agentId: 'custom:review', name: '审稿' } }],
      }],
    });
    readEditor().commands.focus('end');
    readEditor().commands.keyboardShortcut('Backspace');
    await nextTick();
    expect(readEditor().getText()).toBe('');
    expect(assistantStore.inputMentionedAgents).toEqual([]);

    // 粘贴进来的普通文字 `@审稿` 不变成节点。
    readEditor().commands.insertContent('@审稿 只是普通文字');
    await nextTick();
    expect(assistantStore.inputMentionedAgents).toEqual([]);
    expect(JSON.stringify(readEditor().getJSON())).not.toContain('"type":"agentMention"');
  });
});
