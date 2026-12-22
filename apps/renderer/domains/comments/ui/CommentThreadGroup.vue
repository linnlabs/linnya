<!-- 同一处多条评论的单行列表卡片：点哪行原地展开，同时只展开一条，超过四条收起为“还有 N 条”。 -->
<template>
  <section
    class="comment-group"
    :class="{ 'is-raised': hasActiveThread }"
    :aria-label="message('comments.group.ariaLabel', { count: threads.length })"
  >
    <template v-for="thread in view.visible" :key="thread.id">
      <div v-if="activeThreadId === thread.id" class="comment-group__expanded">
        <CommentThread
          ref="expandedThreadRef"
          :thread="thread"
          open
          surface="inline"
          :name-author="nameAuthor"
          :compose="compose"
          @close="handleClose(thread.id)"
          @reply="emit('reply', $event)"
          @edit="emit('edit', $event)"
          @delete="emit('delete', $event)"
          @set-resolved="emit('set-resolved', $event)"
          @open-conversation="emit('open-conversation', $event)"
        />
      </div>

      <button
        v-else
        :ref="el => bindRowRef(thread.id, el)"
        type="button"
        class="comment-group__row"
        :data-thread-id="thread.id"
        @click.stop="selectThread(thread.id)"
        @mouseenter="emit('hover-thread', thread.id)"
        @mouseleave="emit('hover-thread', null)"
      >
        <span class="comment-group__row-text">{{ stripMarkdownToPlainText(thread.body) }}</span>
        <LinnyaIcon
          v-if="isAgentCommentAuthor(thread.author)"
          class="comment-group__row-agent"
          aria-hidden="true"
        />
        <span v-if="thread.replies.length > 0" class="comment-group__row-count">
          {{ thread.replies.length }}
        </span>
      </button>
    </template>

    <button
      v-if="view.hiddenCount > 0"
      type="button"
      class="comment-group__fold"
      @click.stop="expandHidden"
    >
      {{ message('comments.group.moreCount', { count: view.hiddenCount }) }}
    </button>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch, type ComponentPublicInstance } from 'vue';
import type { DocumentCommentThread } from '@app/schemas';
import { LinnyaIcon } from '@linnya/renderer-ui/icons';
import type {
  CommentAuthorNameResolver,
  CommentDeleteEvent,
  CommentEditSubmitEvent,
  CommentOpenConversationEvent,
  CommentReplySubmitEvent,
  CommentSetResolvedEvent,
} from '../definitions/commentUi';
import {
  COMMENT_GROUP_FOLD_LIMIT,
  isAgentCommentAuthor,
  resolveVisibleGroupThreads,
  stripMarkdownToPlainText,
} from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import CommentThread from './CommentThread.vue';

const props = withDefaults(
  defineProps<{
    readonly threads: readonly DocumentCommentThread[];
    readonly activeThreadId?: string | null;
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly compose?: boolean;
  }>(),
  {
    activeThreadId: null,
    nameAuthor: undefined,
    compose: true,
  },
);

const emit = defineEmits<{
  'update:activeThreadId': [threadId: string | null];
  select: [threadId: string | null];
  'hover-thread': [threadId: string | null];
  reply: [payload: CommentReplySubmitEvent];
  edit: [payload: CommentEditSubmitEvent];
  delete: [payload: CommentDeleteEvent];
  'set-resolved': [payload: CommentSetResolvedEvent];
  'open-conversation': [payload: CommentOpenConversationEvent];
}>();

const { message } = useCommentsMessages();
const expandedAll = ref(false);
const expandedThreadRef = ref<InstanceType<typeof CommentThread> | InstanceType<typeof CommentThread>[] | null>(null);
const rowElements = new Map<string, HTMLButtonElement>();

// 仅当由本组件内的行触发打开或 Esc 关闭时转移焦点；外部修改 activeThreadId 时不抢焦点。
let pendingFocusExpandedId: string | null = null;
let pendingReturnFocusId: string | null = null;

const view = computed(() =>
  resolveVisibleGroupThreads(props.threads, props.activeThreadId, expandedAll.value),
);

const hasActiveThread = computed(
  () =>
    props.activeThreadId !== null &&
    props.threads.some(thread => thread.id === props.activeThreadId),
);

function focusExpandedThread(): void {
  const current = expandedThreadRef.value;
  if (Array.isArray(current)) {
    current[0]?.focusThread();
    return;
  }
  current?.focusThread();
}

// 选中项原本在收起部分里时记住已展开，后续合上它不会突然缩回导致位置跳动。
watch(
  () => props.activeThreadId,
  nextId => {
    if (nextId !== null) {
      const index = props.threads.findIndex(thread => thread.id === nextId);
      if (index >= COMMENT_GROUP_FOLD_LIMIT) {
        expandedAll.value = true;
      }
      if (pendingFocusExpandedId === nextId) {
        pendingFocusExpandedId = null;
        void nextTick(() => focusExpandedThread());
      } else {
        pendingFocusExpandedId = null;
      }
      return;
    }
    pendingFocusExpandedId = null;
    if (pendingReturnFocusId !== null) {
      const targetId = pendingReturnFocusId;
      pendingReturnFocusId = null;
      void nextTick(() => rowElements.get(targetId)?.focus());
    }
  },
);

function bindRowRef(threadId: string, element: Element | ComponentPublicInstance | null): void {
  if (element instanceof HTMLButtonElement) {
    rowElements.set(threadId, element);
  } else {
    rowElements.delete(threadId);
  }
}

function selectThread(threadId: string): void {
  pendingFocusExpandedId = threadId;
  emit('update:activeThreadId', threadId);
  emit('select', threadId);
}

function handleClose(threadId: string): void {
  pendingReturnFocusId = threadId;
  emit('update:activeThreadId', null);
  emit('select', null);
}

function expandHidden(): void {
  const firstHiddenId = props.threads[COMMENT_GROUP_FOLD_LIMIT]?.id ?? null;
  expandedAll.value = true;
  if (firstHiddenId) {
    void nextTick(() => rowElements.get(firstHiddenId)?.focus());
  }
}
</script>
