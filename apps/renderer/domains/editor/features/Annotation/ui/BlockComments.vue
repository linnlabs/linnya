<!-- 一段正文的评论：一条是独立卡片，几条合成一张单行列表；正在写的一条按文字先后插在中间。列和弹出卡片共用。 -->
<template>
  <CommentThread
    v-if="single"
    :thread="threads[0]"
    :open="activeThreadId === threads[0].id"
    :surface="surface"
    :highlighted="hoveredThreadIds.has(threads[0].id)"
    :name-author="nameAuthor"
    :agents="agents"
    :agent-run="agentRuns?.get(threads[0].id)"
    @open="activeThreadId = $event"
    @close="emit('close')"
    @mouseenter="setHoveredThread(threads[0].id)"
    @mouseleave="setHoveredThread(null)"
    v-on="threadEvents"
  />
  <CommentThreadGroup
    v-else
    v-model:active-thread-id="activeThreadId"
    v-model:expanded="expanded"
    :threads="threads"
    :surface="surface"
    :highlighted-thread-ids="hoveredThreadIds"
    :draft-index="draft ? draftIndex : null"
    :name-author="nameAuthor"
    :agents="agents"
    :agent-runs="agentRuns"
    @hover-thread="setHoveredThread"
    v-on="threadEvents"
  >
    <template #draft>
      <CommentComposer
        v-if="draft"
        data-comment-draft
        mode="new"
        autofocus
        :model-value="draft.body"
        :error="draft.error && message(commentFailureMessageKey(draft.error))"
        :agents="agents?.choices"
        @pick-agent="drafts.setPickedAgent(draft.id, $event)"
        @update:model-value="writeDraft"
        @submit="submitDraft"
        @cancel="cancelDraft"
      />
    </template>
  </CommentThreadGroup>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, watch } from 'vue';
import type { DocumentCommentThread } from '@app/schemas';
import {
  COMMENT_AUTHOR_NAME_KEY,
  CommentComposer,
  CommentThread,
  CommentThreadGroup,
  commentFailureMessageKey,
  useCommentDraftStore,
  useCommentsMessages,
  useCommentThreadActions,
  type CommentThreadSurface,
  type DocumentCommentsController,
} from '@/domains/comments';
import type { EditorComments } from '../definitions/editorComments';

const props = defineProps<{
  readonly blockId: string;
  readonly comments: EditorComments;
  readonly controller: DocumentCommentsController;
  readonly threads: readonly DocumentCommentThread[];
  readonly surface: CommentThreadSurface;
}>();
const expanded = defineModel<boolean>('expanded', { default: false });
const emit = defineEmits<{
  /** 用 Esc 收起了唯一的一条。 */
  close: [];
}>();

const { message } = useCommentsMessages();
const { agents, agentRuns, activeThreadId, hoveredThreadIds, draftIndex, setHoveredThread, writeDraft, submitDraft, cancelDraft } = props.comments;
const { threadEvents } = useCommentThreadActions(() => props.controller, agents);
const drafts = useCommentDraftStore();
const authorName = inject(COMMENT_AUTHOR_NAME_KEY, undefined);
const nameAuthor = computed(() => authorName?.value);
const draft = computed(() => (props.comments.draft.value?.blockId === props.blockId ? props.comments.draft.value : null));
const single = computed(() => !draft.value && props.threads.length === 1);

// 正在回复或修改时别处加了一条，独立卡片会换成分组，输入框跟着重建：字在草稿里，焦点和光标要自己接回去。
watch(single, () => {
  const input = document.activeElement;
  const card = input instanceof HTMLTextAreaElement ? input.closest('.comment-thread.is-open') : null;
  // 换掉的是卡片或分组本身，外面那一层还在。
  const container = (card?.closest('.comment-group') ?? card)?.parentElement;
  if (!(input instanceof HTMLTextAreaElement) || !container) return;
  const readInputs = () => [...container.querySelectorAll<HTMLTextAreaElement>('.comment-thread.is-open textarea')];
  const index = readInputs().indexOf(input);
  const { selectionStart, selectionEnd } = input;
  void nextTick(() => {
    const next = readInputs()[index];
    next?.focus();
    next?.setSelectionRange(selectionStart, selectionEnd);
  });
}, { flush: 'pre' });
</script>
