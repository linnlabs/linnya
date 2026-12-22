<!-- 右侧评论列表面板：未解决 / 已解决双页签、引用定位、内容已删除置底、批量解决 Agent 已回复。 -->
<template>
  <aside class="comment-list" :aria-label="message('comments.list.title')">
    <header class="comment-list__header">
      <h3 class="comment-list__title">{{ message('comments.list.title') }}</h3>
      <slot name="header-actions" />
      <IconButton
        v-if="showClose"
        size="sm"
        :label="message('comments.action.close')"
        @click="emit('close')"
      >
        <CloseIcon />
      </IconButton>
    </header>

    <div class="comment-list__tabs">
      <SegmentedTabs
        :model-value="currentTab"
        :tabs="tabs"
        :aria-label="message('comments.list.tabsAriaLabel')"
        @update:model-value="handleTabChange"
      />
    </div>

    <div class="comment-list__body">
      <p v-if="currentThreads.length === 0" class="comment-list__empty">
        {{ emptyText }}
      </p>

      <div v-else class="comment-list__items">
        <div
          v-for="(thread, index) in currentThreads"
          :key="thread.id"
          class="comment-list__item"
          :class="{
            'is-first': index === 0,
            'is-active': activeThreadId === thread.id,
            'is-deleted': thread.anchor === 'deleted',
          }"
          :data-thread-id="thread.id"
          @click="activeThreadId !== thread.id && handleSelectThread(thread)"
        >
          <p class="comment-quote" :class="{ 'is-lost': thread.anchor !== 'current' }">
            <q class="comment-quote__text" :title="targetText(thread)">
              {{ targetText(thread) }}
            </q>
            <em v-if="anchorStatusLabel(thread)" class="comment-quote__status">
              {{ anchorStatusLabel(thread) }}
            </em>
          </p>
          <CommentThread
            :ref="el => bindThreadRef(thread.id, el)"
            :thread="thread"
            :open="activeThreadId === thread.id"
            surface="inline"
            :show-anchor-status="false"
            :name-author="nameAuthor"
            @open="handleSelectThread(thread)"
            @close="handleCloseThread(thread.id)"
            @reply="emit('reply', $event)"
            @edit="emit('edit', $event)"
            @delete="emit('delete', $event)"
            @set-resolved="emit('set-resolved', $event)"
            @open-conversation="emit('open-conversation', $event)"
          />
        </div>
      </div>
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
import { computed, nextTick, ref, watch, type ComponentPublicInstance } from 'vue';
import type { DocumentCommentLabel, DocumentCommentThread } from '@app/schemas';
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
  resolveCommentTargetText,
} from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import CommentThread from './CommentThread.vue';

interface FocusableCommentThread {
  readonly focusThread: () => void;
  readonly focusTrigger: () => void;
}

function isFocusableCommentThread(value: unknown): value is FocusableCommentThread {
  return (
    typeof value === 'object' &&
    value !== null &&
    'focusThread' in value &&
    typeof value.focusThread === 'function' &&
    'focusTrigger' in value &&
    typeof value.focusTrigger === 'function'
  );
}

const props = withDefaults(
  defineProps<{
    readonly threads: readonly DocumentCommentThread[];
    readonly activeThreadId?: string | null;
    readonly tab?: CommentListTab;
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly showClose?: boolean;
    readonly batchResolving?: boolean;
  }>(),
  {
    activeThreadId: null,
    tab: undefined,
    nameAuthor: undefined,
    showClose: true,
    batchResolving: false,
  },
);

const emit = defineEmits<{
  'update:activeThreadId': [threadId: string | null];
  'update:tab': [tab: CommentListTab];
  select: [threadId: string | null];
  reveal: [threadId: string];
  close: [];
  reply: [payload: CommentReplySubmitEvent];
  edit: [payload: CommentEditSubmitEvent];
  delete: [payload: CommentDeleteEvent];
  'set-resolved': [payload: CommentSetResolvedEvent];
  'open-conversation': [payload: CommentOpenConversationEvent];
  'resolve-agent-replied': [threadIds: readonly string[]];
}>();

const { message, t } = useCommentsMessages();
const internalTab = ref<CommentListTab>('unresolved');
const threadRefs = new Map<string, FocusableCommentThread>();

// 仅当由列表项自己点开或按 Esc 收起时转移焦点；外部通过 prop 改动 activeThreadId 不抢焦点。
let pendingFocusThreadId: string | null = null;
let pendingReturnFocusId: string | null = null;

const currentTab = computed<CommentListTab>(() => props.tab ?? internalTab.value);
const partitioned = computed(() => partitionCommentThreads(props.threads));
const currentThreads = computed(() =>
  currentTab.value === 'unresolved' ? partitioned.value.unresolved : partitioned.value.resolved,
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
  currentTab.value === 'unresolved'
    ? message('comments.list.emptyUnresolved')
    : message('comments.list.emptyResolved'),
);

const agentRepliedThreadIds = computed(() =>
  listAgentRepliedThreadIds(partitioned.value.unresolved),
);

const showAgentBatchFooter = computed(
  () => currentTab.value === 'unresolved' && agentRepliedThreadIds.value.length > 0,
);

const batchResolveButtonText = computed(() => {
  if (props.batchResolving) return message('comments.list.resolvingAgentReplied');
  const count = agentRepliedThreadIds.value.length;
  return message(
    count === 1 ? 'comments.list.resolveAgentRepliedOne' : 'comments.list.resolveAgentReplied',
    { count },
  );
});

watch(
  () => props.activeThreadId,
  nextId => {
    if (nextId !== null) {
      if (pendingFocusThreadId === nextId) {
        pendingFocusThreadId = null;
        void nextTick(() => threadRefs.get(nextId)?.focusThread());
      } else {
        pendingFocusThreadId = null;
      }
      return;
    }
    pendingFocusThreadId = null;
    if (pendingReturnFocusId !== null) {
      const targetId = pendingReturnFocusId;
      pendingReturnFocusId = null;
      void nextTick(() => threadRefs.get(targetId)?.focusTrigger());
    }
  },
);

function bindThreadRef(threadId: string, instance: Element | ComponentPublicInstance | null): void {
  if (isFocusableCommentThread(instance)) {
    threadRefs.set(threadId, instance);
  } else {
    threadRefs.delete(threadId);
  }
}

function resolveLabelText(label: DocumentCommentLabel): string {
  if (typeof label === 'string') return label;
  return t({ key: label.key, fallback: label.fallback ?? label.key, params: label.params });
}

function targetText(thread: DocumentCommentThread): string {
  return resolveCommentTargetText(thread.target, resolveLabelText);
}

function anchorStatusLabel(thread: DocumentCommentThread): string {
  if (thread.anchor === 'changed') return message('comments.anchor.changed');
  if (thread.anchor === 'deleted') return message('comments.anchor.deleted');
  return '';
}

function handleTabChange(nextTab: string): void {
  if (nextTab !== 'unresolved' && nextTab !== 'resolved') return;
  internalTab.value = nextTab;
  emit('update:tab', nextTab);
}

function handleSelectThread(thread: DocumentCommentThread): void {
  pendingFocusThreadId = thread.id;
  emit('update:activeThreadId', thread.id);
  emit('select', thread.id);
  // 内容已删除时只展开查看讨论，不发定位过去。
  if (thread.anchor !== 'deleted') {
    emit('reveal', thread.id);
  }
}

function handleCloseThread(threadId: string): void {
  pendingReturnFocusId = threadId;
  emit('update:activeThreadId', null);
  emit('select', null);
}
</script>
