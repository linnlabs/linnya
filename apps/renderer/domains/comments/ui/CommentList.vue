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

    <div ref="scrollBodyRef" class="comment-list__body">
      <p v-if="currentThreads.length === 0" class="comment-list__empty">
        {{ emptyText }}
      </p>

      <div
        v-else-if="shouldVirtualize"
        class="comment-list__items"
        :style="{ height: `${virtualizer.getTotalSize()}px` }"
      >
        <div
          v-for="virtualItem in virtualizer.getVirtualItems()"
          :key="currentThreads[virtualItem.index]?.id ?? virtualItem.index"
          :ref="el => measureVirtualRow(el)"
          :data-index="virtualItem.index"
          class="comment-list__virtual-slot"
          :style="{ transform: `translateY(${virtualItem.start}px)` }"
        >
          <div
            v-if="currentThreads[virtualItem.index]"
            class="comment-list__item"
            :class="{
              'is-first': virtualItem.index === 0,
              'is-active': activeThreadId === currentThreads[virtualItem.index]!.id,
              'is-deleted': currentThreads[virtualItem.index]!.anchor === 'deleted',
            }"
            :data-thread-id="currentThreads[virtualItem.index]!.id"
            @click="
              activeThreadId !== currentThreads[virtualItem.index]!.id &&
                handleSelectThread(currentThreads[virtualItem.index]!)
            "
          >
            <p
              class="comment-quote"
              :class="{ 'is-lost': currentThreads[virtualItem.index]!.anchor !== 'current' }"
            >
              <q
                class="comment-quote__text"
                :title="targetText(currentThreads[virtualItem.index]!)"
              >
                {{ targetText(currentThreads[virtualItem.index]!) }}
              </q>
              <em
                v-if="anchorStatusLabel(currentThreads[virtualItem.index]!)"
                class="comment-quote__status"
              >
                {{ anchorStatusLabel(currentThreads[virtualItem.index]!) }}
              </em>
            </p>
            <CommentThread
              :ref="el => bindThreadRef(currentThreads[virtualItem.index]!.id, el)"
              :thread="currentThreads[virtualItem.index]!"
              :open="activeThreadId === currentThreads[virtualItem.index]!.id"
              surface="inline"
              :show-anchor-status="false"
              :actor="actor"
              :name-author="nameAuthor"
              @open="handleSelectThread(currentThreads[virtualItem.index]!)"
              @close="handleCloseThread(currentThreads[virtualItem.index]!.id)"
              @reply="emit('reply', $event)"
              @edit="emit('edit', $event)"
              @delete="emit('delete', $event)"
              @set-resolved="emit('set-resolved', $event)"
              @open-conversation="emit('open-conversation', $event)"
            />
          </div>
        </div>
      </div>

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
            :actor="actor"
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
import { useVirtualizer } from '@tanstack/vue-virtual';
import type {
  DocumentCommentAuthor,
  DocumentCommentLabel,
  DocumentCommentThread,
} from '@app/schemas';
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
import { canResolveThread, DEFAULT_UI_COMMENT_ACTOR } from '../functions/commentPermissions';
import {
  listAgentRepliedThreadIds,
  partitionCommentThreads,
  resolveCommentTargetText,
} from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import CommentThread from './CommentThread.vue';

/** 列表超过该条数时启用虚拟列表，兼顾小列表自然 Tab 顺序与大列表（如 200+ 条）滚动流畅度。 */
const VIRTUALIZE_THRESHOLD = 60;
const ESTIMATED_ROW_HEIGHT = 112;

interface ThreadInstance {
  readonly focusTrigger?: () => void;
}

const props = withDefaults(
  defineProps<{
    readonly threads: readonly DocumentCommentThread[];
    readonly activeThreadId?: string | null;
    readonly tab?: CommentListTab;
    readonly actor?: DocumentCommentAuthor;
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly showClose?: boolean;
    readonly batchResolving?: boolean;
  }>(),
  {
    activeThreadId: null,
    tab: undefined,
    actor: () => DEFAULT_UI_COMMENT_ACTOR,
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
const scrollBodyRef = ref<HTMLElement | null>(null);
const threadRefs = new Map<string, ThreadInstance>();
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
  () =>
    currentTab.value === 'unresolved' &&
    canResolveThread(props.actor) &&
    agentRepliedThreadIds.value.length > 0,
);

const batchResolveButtonText = computed(() => {
  if (props.batchResolving) return message('comments.list.resolvingAgentReplied');
  const count = agentRepliedThreadIds.value.length;
  return message(
    count === 1 ? 'comments.list.resolveAgentRepliedOne' : 'comments.list.resolveAgentReplied',
    { count },
  );
});

const shouldVirtualize = computed(() => currentThreads.value.length >= VIRTUALIZE_THRESHOLD);

const virtualizerOptions = computed(() => ({
  count: shouldVirtualize.value ? currentThreads.value.length : 0,
  getScrollElement: () => scrollBodyRef.value,
  estimateSize: () => ESTIMATED_ROW_HEIGHT,
  overscan: 6,
  getItemKey: (index: number) => currentThreads.value[index]?.id ?? index,
  initialRect: { width: 344, height: 600 },
}));

const virtualizer = useVirtualizer(virtualizerOptions);

function measureVirtualRow(el: Element | ComponentPublicInstance | null): void {
  if (el instanceof HTMLElement) {
    virtualizer.value.measureElement(el);
  }
}

watch(shouldVirtualize, enabled => {
  if (!enabled) return;
  void nextTick(() => virtualizer.value.measure());
});

watch(
  () => props.activeThreadId,
  nextId => {
    if (nextId !== null || pendingReturnFocusId === null) return;
    const targetId = pendingReturnFocusId;
    pendingReturnFocusId = null;
    void nextTick(() => threadRefs.get(targetId)?.focusTrigger?.());
  },
);

function bindThreadRef(threadId: string, instance: Element | ComponentPublicInstance | null): void {
  if (instance && typeof instance === 'object' && 'focusTrigger' in instance) {
    threadRefs.set(threadId, instance as ThreadInstance);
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
