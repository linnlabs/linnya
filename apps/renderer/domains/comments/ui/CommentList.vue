<!-- 右侧评论列表面板：未解决 / 已解决双页签、引用定位、内容已删除置底、批量解决 Agent 已回复。 -->
<template>
  <aside
    ref="rootRef"
    tabindex="-1"
    class="comment-list"
    :aria-label="message('comments.list.title')"
    @keydown.esc="handleEscape"
  >
    <header class="comment-list__header">
      <h3 class="comment-list__title">{{ message('comments.list.title') }}</h3>
      <slot name="header-actions" />
      <IconButton
        v-if="showClose"
        size="sm"
        :label="message('comments.action.close')"
        @click="emit('close', 'button')"
      >
        <CloseIcon />
      </IconButton>
    </header>

    <div class="comment-list__tabs">
      <SegmentedTabs
        :model-value="tab"
        :tabs="tabs"
        :aria-label="message('comments.list.tabsAriaLabel')"
        @update:model-value="tab = $event === 'resolved' ? 'resolved' : 'unresolved'"
      />
    </div>

    <div ref="bodyRef" class="comment-list__body">
      <p v-if="currentThreads.length === 0" class="comment-list__empty">
        {{ emptyText }}
      </p>

      <template v-else>
        <CommentThread
          v-for="thread in currentThreads"
          :key="thread.id"
          class="comment-list__item"
          :data-thread-id="thread.id"
          :thread="thread"
          :open="activeThreadId === thread.id"
          surface="inline"
          show-target
          :name-author="nameAuthor"
          @open="openThread(thread)"
          @close="activeThreadId = null"
          @reply="emit('reply', $event)"
          @edit="emit('edit', $event)"
          @delete="emit('delete', $event)"
          @set-resolved="emit('set-resolved', $event)"
          @open-conversation="emit('open-conversation', $event)"
        />
      </template>
    </div>

    <footer
      v-if="showAgentBatchFooter"
      class="comment-list__footer"
    >
      <BaseButton
        variant="tint"
        size="md"
        block
        :disabled="batchResolving"
        @click="emit('resolve-agent-replied', agentRepliedThreadIds)"
      >
        {{ batchResolveButtonText }}
      </BaseButton>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { DocumentCommentThread } from '@app/schemas';
import { BaseButton, IconButton, SegmentedTabs } from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import type {
  CommentAuthorNameResolver,
  CommentDeleteEvent,
  CommentEditSubmitEvent,
  CommentListTab,
  CommentOpenConversationEvent,
  CommentReplySubmitEvent,
  CommentSetResolvedEvent,
} from '../definitions/commentUi';
import {
  listAgentRepliedThreadIds,
  partitionCommentThreads,
} from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import CommentThread from './CommentThread.vue';

const activeThreadId = defineModel<string | null>('activeThreadId', { default: null });
const tab = defineModel<CommentListTab>('tab', { default: 'unresolved' });

const props = withDefaults(
  defineProps<{
    readonly threads: readonly DocumentCommentThread[];
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly showClose?: boolean;
    readonly batchResolving?: boolean;
  }>(),
  {
    nameAuthor: undefined,
    showClose: true,
    batchResolving: false,
  },
);

const emit = defineEmits<{
  reveal: [threadId: string];
  close: [source?: 'button' | 'escape'];
  reply: [payload: CommentReplySubmitEvent];
  edit: [payload: CommentEditSubmitEvent];
  delete: [payload: CommentDeleteEvent];
  'set-resolved': [payload: CommentSetResolvedEvent];
  'open-conversation': [payload: CommentOpenConversationEvent];
  'resolve-agent-replied': [threadIds: readonly string[]];
}>();

const { message } = useCommentsMessages();
const rootRef = ref<HTMLElement | null>(null);
const bodyRef = ref<HTMLElement | null>(null);

const partitioned = computed(() => partitionCommentThreads(props.threads));
const currentThreads = computed(() =>
  tab.value === 'unresolved' ? partitioned.value.unresolved : partitioned.value.resolved,
);

const tabs = computed(() => [
  {
    id: 'unresolved',
    label: message('comments.list.tabUnresolved'),
    count: partitioned.value.unresolved.length,
  },
  {
    id: 'resolved',
    label: message('comments.list.tabResolved'),
    count: partitioned.value.resolved.length,
  },
]);

const emptyText = computed(() =>
  tab.value === 'unresolved'
    ? message('comments.list.emptyUnresolved')
    : message('comments.list.emptyResolved'),
);

const agentRepliedThreadIds = computed(() =>
  listAgentRepliedThreadIds(partitioned.value.unresolved),
);

const showAgentBatchFooter = computed(
  () => tab.value === 'unresolved' && agentRepliedThreadIds.value.length > 0,
);

const batchResolveButtonText = computed(() => {
  if (props.batchResolving) return message('comments.list.resolvingAgentReplied');
  const count = agentRepliedThreadIds.value.length;
  return message(
    count === 1 ? 'comments.list.resolveAgentRepliedOne' : 'comments.list.resolveAgentReplied',
    { count },
  );
});

// 选中讨论变化时切到它所在页签，并确保条目进入可视区域（已在视口内时 block: 'nearest' 不动）。
watch(
  activeThreadId,
  async nextId => {
    if (nextId === null) return;
    const thread = props.threads.find(item => item.id === nextId);
    if (!thread) return;
    const targetTab: CommentListTab = thread.resolvedAt === null ? 'unresolved' : 'resolved';
    if (tab.value !== targetTab) {
      tab.value = targetTab;
    }
    await nextTick();
    if (activeThreadId.value !== nextId) return;
    const container = bodyRef.value;
    if (!container) return;
    for (const child of container.children) {
      if (child instanceof HTMLElement && child.dataset.threadId === nextId) {
        child.scrollIntoView?.({ block: 'nearest' });
        return;
      }
    }
  },
  { flush: 'post', immediate: true },
);

function openThread(thread: DocumentCommentThread): void {
  activeThreadId.value = thread.id;
  // 内容已删除时没有地方可去，只展开看讨论。
  if (thread.anchor !== 'deleted') emit('reveal', thread.id);
}

function handleEscape(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;
  // 有展开的评论时由该条讨论接管 Esc，仅在全部收起时关闭整个列表。
  if (activeThreadId.value !== null) return;
  event.preventDefault();
  event.stopPropagation();
  emit('close', 'escape');
}

function focusPanel(): void {
  rootRef.value?.focus({ preventScroll: true });
}

defineExpose({
  focusPanel,
});
</script>
