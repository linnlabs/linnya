import { computed, nextTick, ref, shallowRef, watch, type Ref } from 'vue';
import type { CommentAgentChoice } from '../definitions/commentAgents';
import {
  insertCommentAgentMention,
  readCommentAgentQuery,
  type CommentAgentQuery,
} from '../functions/commentAgentMention';

/** 输入框里打 @ 时的名单：什么时候弹、筛出谁、选中后怎么写回正文。光标位置只有原生输入框知道，所以跟着它读。 */
export function useCommentAgentMentionMenu(options: {
  readonly body: () => string;
  /** 能交给谁；为空时不弹，例如修改旧评论、这条讨论正在处理。 */
  readonly choices: () => readonly CommentAgentChoice[];
  readonly input: Readonly<Ref<HTMLTextAreaElement | null>>;
  readonly write: (body: string) => void;
  readonly picked: (agentId: string) => void;
}) {
  const caret = ref<number | null>(null);
  /** 按 Esc 收起、或已经选过的那个 @：接着打字不再弹，换一个 @ 才弹。 */
  const settledAt = ref<number | null>(null);

  const found = computed<CommentAgentQuery | null>(() => (
    caret.value === null ? null : readCommentAgentQuery(options.body(), caret.value, options.choices())
  ));
  const isOpen = computed(() => found.value !== null && found.value.start !== settledAt.value);
  /** 收起时名单还在退场，内容留着最后的样子。 */
  const shownChoices = shallowRef<readonly CommentAgentChoice[]>([]);

  watch(found, query => {
    if (query) shownChoices.value = query.choices;
  });
  // 这个 @ 被删掉以后，同一个位置再打一个 @ 是新的一次。
  watch(options.body, body => {
    if (settledAt.value !== null && body.charAt(settledAt.value) !== '@') settledAt.value = null;
  });

  /** 打字、移动光标、点到别处之后都重新看光标在哪。选中了一段文字时不算在输入。 */
  function syncCaret(): void {
    const input = options.input.value;
    caret.value = input && input.selectionStart === input.selectionEnd ? input.selectionStart : null;
  }

  function close(): void {
    if (found.value) settledAt.value = found.value.start;
  }

  async function select(agentId: string): Promise<void> {
    const query = found.value;
    const choice = query?.choices.find(item => item.agentId === agentId);
    if (!query || !choice) return;
    const next = insertCommentAgentMention(options.body(), query, choice.name);
    settledAt.value = query.start;
    caret.value = next.caret;
    options.picked(agentId);
    options.write(next.body);
    // 正文由外面写回输入框，写回时光标会跑到末尾；等它写好再放到名字后面。
    await nextTick();
    options.input.value?.setSelectionRange(next.caret, next.caret);
  }

  return {
    isOpen,
    shownChoices,
    syncCaret,
    leave: () => { caret.value = null; },
    close,
    select,
  };
}
