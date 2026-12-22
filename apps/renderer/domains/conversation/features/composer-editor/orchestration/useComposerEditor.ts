import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue';
import { Editor as TiptapEditor, EditorContent } from '@tiptap/vue-3';
import type { AnyExtension } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { Placeholder, UndoRedo as History } from '@tiptap/extensions';
import { history } from '@tiptap/pm/history';
import HardBreak from '@tiptap/extension-hard-break';
import type { MentionedAgent } from '@app/schemas';
import { useAssistantStore } from '../../../store/assistantStore';
import {
  offerComposerInputFocus,
  registerComposerInputFocus,
  takeOfferedComposerInputFocus,
} from '../../composer-focus';
import {
  createRegisteredConversationInputEditorExtensions,
  type ConversationInputInlineToken,
} from '../../input-extensions';
import {
  AGENT_MENTION_NODE_NAME,
  AgentMentionNode,
  extractMentionedAgentsFromEditor,
} from '../extension/AgentMentionNode';
import { getEditorPlainText, plainTextToTiptapContent } from '../functions/composerPlainText';

/**
 * 说明：
 * - 这里显式使用 `@tiptap/vue-3` 导出的 Editor 实例类型：
 *   - 该类型与 `<editor-content :editor="...">` 的 prop 定义保持一致；
 *   - 避免因“同名 Editor 来自不同声明/包”造成的 TS 不兼容报错。
 * - 用 `EditorContent` 的 props 类型作为“单一真源”，彻底避免 tiptap 的 Editor 类型在不同导出路径下出现不兼容。
 */
export type ComposerEditor = NonNullable<InstanceType<typeof EditorContent>['$props']['editor']>;

export interface ComposerEditorOptions {
  /** 输入框当前是否不可编辑（历史恢复、提交中、运行中等）。 */
  readonly isDisabled: Readonly<Ref<boolean>>;
  /** 扩展运行流式输出时按键仍走正常路径，即使输入框已禁用。 */
  readonly isStreaming: Readonly<Ref<boolean>>;
  /** 编辑器占位符；正文为空时显示。 */
  readonly placeholder: Readonly<Ref<string>>;
  /** @ 引用候选的 Suggestion 扩展，以及它当前是否打开。 */
  readonly suggestionExtension: AnyExtension;
  readonly isSuggestionOpen: () => boolean;
  /** Enter（不带 Shift）要发送；是否真的能发由调用方判断。 */
  readonly onSubmit: () => void;
  /** 粘贴事件：返回 true 表示已处理（例如粘贴的是图片），编辑器不再插入内容。 */
  readonly onPaste: (event: ClipboardEvent) => boolean;
  /** 用户编辑引起的正文变化；草稿 store 已由本 composable 写回，这里通知输入扩展等外部观察者。 */
  readonly onTextChange: (text: string) => void;
}

function sameMentionedAgents(
  left: readonly MentionedAgent[],
  right: readonly MentionedAgent[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((item, index) => (
    item.agent_id === right[index]?.agent_id && item.name === right[index]?.name
  ));
}

/**
 * 输入框的 Tiptap 编辑器：创建与销毁、草稿 store 与编辑器正文的双向同步、可编辑状态、键盘与粘贴入口。
 * 草稿的真值在 assistantStore（inputText + inputMentionedAgents）；编辑器只是它的一个视图，所以回写编辑器时不再触发 update。
 */
export function useComposerEditor(options: ComposerEditorOptions) {
  const assistantStore = useAssistantStore();

  /** 内部用 `null` 表示“尚未创建 Editor”；传给 `<EditorContent>` 时用 `editor ?? undefined` 对齐 props 类型。 */
  const editor = shallowRef<ComposerEditor | null>(null);
  const unregisterInputFocus = registerComposerInputFocus(() => {
    const current = editor.value;
    if (!current || !current.view.dom.getClientRects().length) return false;
    return current.commands.focus();
  });

  function insertInlineToken(token: ConversationInputInlineToken): boolean {
    if (!editor.value) return false;
    return editor.value
      .chain()
      .focus()
      .insertContent({
        type: token.type,
        attrs: { ...token.attributes },
      })
      .run();
  }

  /** 编辑器里当前可发送的纯文本（保留换行）。 */
  function readPlainText(): string {
    return getEditorPlainText(editor.value);
  }

  /** 按出现顺序从编辑器里读取去重后的 @ Agent 名单。 */
  function readMentionedAgents(): MentionedAgent[] {
    return extractMentionedAgentsFromEditor(editor.value);
  }

  function writeDraftToStore(text: string, mentionedAgents: readonly MentionedAgent[]): void {
    if (typeof assistantStore.setInputDraft === 'function') {
      assistantStore.setInputDraft({ text, mentionedAgents });
    } else {
      assistantStore.setInputText(text);
    }
  }

  function clearComposerText(): void {
    writeDraftToStore('', []);
    editor.value?.commands.clearContent();
  }

  function insertAgentMention(agent: { readonly agentId: string; readonly name: string }): boolean {
    if (!editor.value) return false;
    return editor.value
      .chain()
      .focus()
      .insertContent([
        {
          type: AGENT_MENTION_NODE_NAME,
          attrs: { agentId: agent.agentId, name: agent.name },
        },
        { type: 'text', text: ' ' },
      ])
      .run();
  }

  /**
   * 中文说明（根因级修复）：
   * - 之前这里监听旧模式选择器并在 nextTick 里调 editor.commands.focus()；
   * - Tiptap focus() 会创建并分发 ProseMirror 事务（即使文档没变），触发：
   *   1) 所有插件的 apply/handleDOMEvents
   *   2) 浏览器焦点事件级联（focusin/focusout）
   *   3) CSS :focus-within 变动，引发多层 box-shadow 过渡动画的逐帧重绘
   * - 编辑器已有较多内容时，整条链路代价显著更高
   * - 而且这个 watch 的 UX 也不好：用户刚点了选择器，焦点却被强制拉回编辑器
   * - 移除后，用户下次点击编辑器或按 Tab 自然获得焦点即可
   */

  let hadFocusBeforeDisable = false;
  const syncEditorEditable = () => {
    /**
     * 历史会话正在恢复时，底部输入框必须真正不可编辑。
     * 只改视觉 class 不够：Tiptap 仍可能保留焦点并接收键盘事件。
     */
    // emitUpdate=false：切换可编辑状态不是正文变化。Tiptap 默认会发 update，onUpdate 随即把编辑器正文
    // 写回草稿 store 并通知输入扩展重新解析（挂载时一次、每轮回复开始和结束各一次）；草稿真值在 store，
    // 这三次写回都没有新内容，却可能在恢复与写回交错时把尚未同步的编辑器内容当成新草稿。
    const current = editor.value;
    if (!current) return;
    const isDisabled = options.isDisabled.value;
    if (isDisabled) hadFocusBeforeDisable = current.view.hasFocus();
    current.setEditable(!isDisabled, false);
    // 发送时会短暂停用输入框，浏览器随之把焦点收到页面上；恢复后还给输入框，用户才能接着打字插话。
    // 停用期间用户已经点了别处的，不抢。
    if (isDisabled) return;
    if (hadFocusBeforeDisable && document.activeElement === document.body) current.view.focus();
    hadFocusBeforeDisable = false;
  };

  /** 撤销历史属于编辑器实例。卸下再装回 history 插件即可清空，不重建编辑器，光标和焦点都不受影响。 */
  function resetUndoHistory(current: ComposerEditor): void {
    current.unregisterPlugin('history');
    current.registerPlugin(history());
  }

  function renderDraftContent(
    current: ComposerEditor,
    newText: string,
    newMentions: readonly MentionedAgent[],
  ): void {
    /**
     * 根因修复：
     * - 之前用 `editor.getText()` 做比较，遇到 hard_break/原子节点时序列化规则不一致，导致误判“内容不同”；
     * - 随后 `setContent(string)` 会把 '\n' 当作普通文本/HTML 解析掉，直接抹掉换行节点；
     * - 这里改为：用同一套序列化函数 `getEditorPlainText` 与 `extractMentionedAgentsFromEditor`
     *   对齐比较口径，并用 JSON content 回写，确保换行与 @ Agent 节点稳定还原。
     */
    const currentText = getEditorPlainText(current);
    const currentMentions = extractMentionedAgentsFromEditor(current);
    if (currentText === newText && sameMentionedAgents(currentMentions, newMentions)) return;

    // emitUpdate=false：避免“回写编辑器”再次触发 onUpdate，引发不必要的状态抖动
    current.commands.setContent(plainTextToTiptapContent(newText, newMentions), { emitUpdate: false });
  }

  // 监听来自 store 的草稿变化，并同步到编辑器
  watch(
    () => [
      assistantStore.composerDraftOwner,
      assistantStore.inputText,
      assistantStore.inputMentionedAgents ?? [],
    ] as const,
    ([owner, text, mentionedAgents], [previousOwner]) => {
      const current = editor.value;
      if (!current) return;
      renderDraftContent(current, text, mentionedAgents);
      // 换到另一段对话的草稿后，不能把上一段对话的字撤销回来。
      if (owner !== previousOwner) resetUndoHistory(current);
    }
  );

  watch(options.isDisabled, syncEditorEditable);

  // Tiptap 编辑器初始化
  onMounted(() => {
    const takesFocus = takeOfferedComposerInputFocus();
    editor.value = new TiptapEditor({
      extensions: [
        Document,
        Paragraph.configure({
          HTMLAttributes: {
            class: 'ai-assistant-paragraph',
          },
        }),
        Text,
        HardBreak,
        AgentMentionNode,
        options.suggestionExtension,
        ...createRegisteredConversationInputEditorExtensions(),
        History,
        Placeholder.configure({
          placeholder: () => options.placeholder.value,
        }),
      ],
      // Surface 在主区与右侧之间切换时会按生命周期重建编辑器；草稿真值在 store，
      // 初始化必须从同一真值恢复，不能等待一次不会发生的 inputText 变更。
      content: plainTextToTiptapContent(
        assistantStore.inputText,
        assistantStore.inputMentionedAgents ?? [],
      ),
      autofocus: takesFocus ? 'end' : false,
      editable: !options.isDisabled.value,
      editorProps: {
        attributes: {
          class: 'ai-assistant-tiptap-editor',
          'data-linnya-scrollbar': 'medium',
          spellcheck: 'false',
          autocorrect: 'off',
          autocapitalize: 'off',
        },
        handleKeyDown: (view, event) => {
          if (options.isDisabled.value && !options.isStreaming.value) {
            return true;
          }

          // @ 候选打开时，键盘事件必须交给 Suggestion 插件；否则宿主会先吃掉 Enter 并发送消息。
          if (options.isSuggestionOpen()) {
            return false;
          }

          // 处理回车键行为
          if (event.key === 'Enter') {
            if (event.shiftKey) {
              // Shift + Enter: 插入硬换行符
              event.preventDefault();
              return editor.value?.commands.setHardBreak() || false;
            } else {
              // Enter: 发送消息
              event.preventDefault();
              options.onSubmit();
              return true;
            }
          }
          return false;
        },
        handlePaste: (_view, event) => options.onPaste(event),
      },
      onUpdate: ({ editor }) => {
        // 使用统一序列化逻辑，确保换行与 @ Agent 名单稳定保留
        const currentText = getEditorPlainText(editor);
        const currentMentions = extractMentionedAgentsFromEditor(editor);
        writeDraftToStore(currentText, currentMentions);
        options.onTextChange(currentText);

        // 根因修复：
        // 输入区滚动位置应由编辑器原生行为和用户光标位置共同决定，
        // 不能在每次更新时强制拉到底部，否则会破坏“在中间/开头编辑长文本”的体验。
      },
    });

    syncEditorEditable();
    // 接手时仍在停用就先记着，恢复可编辑时再聚焦。
    if (takesFocus && options.isDisabled.value) hadFocusBeforeDisable = true;
  });

  // 组件销毁前销毁Tiptap编辑器
  onBeforeUnmount(() => {
    unregisterInputFocus();
    const current = editor.value;
    if (!current) return;
    if (current.view.hasFocus() || (hadFocusBeforeDisable && document.activeElement === document.body)) {
      offerComposerInputFocus();
    }
    current.destroy();
  });

  return {
    editor,
    insertInlineToken,
    insertAgentMention,
    readPlainText,
    readMentionedAgents,
    clearComposerText,
  };
}
