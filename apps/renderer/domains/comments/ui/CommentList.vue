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
        @click="emit('close')"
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
          :agents="agents"
          :agent-run="agentRuns?.get(thread.id)"
          @open="openThread(thread)"
          @close="activeThreadId = null"
          @reply="emit('reply', $event)"
          @edit="emit('edit', $event)"
          @delete="emit('delete', $event)"
          @set-resolved="emit('set-resolved', $event)"
          @open-conversation="emit('open-conversation', $event)"
          @retry-agent="emit('retry-agent', $event)"
          @stop-agent="emit('stop-agent', $event)"
        />
      </template>
    </div>

    <footer
      v-if="tab === 'unresolved' && (threadIdsForAgent.length > 0 || agentRepliedThreadIds.length > 0)"
      class="comment-list__footer"
    >
      <div v-if="threadIdsForAgent.length > 0" ref="handOverRef">
        <BaseButton
          variant="secondary"
          size="md"
          block
          aria-haspopup="menu"
          :aria-expanded="agentMenuOpen"
          :aria-controls="agentMenuOpen ? agentMenuId : undefined"
          @click.stop="agentMenuOpen = !agentMenuOpen"
        >
          {{ handOverButtonText }}
        </BaseButton>
      </div>
      <BaseButton
        v-if="agentRepliedThreadIds.length > 0"
        variant="tint"
        size="md"
        block
        :disabled="batchResolving"
        @click="emit('resolve-agent-replied', agentRepliedThreadIds)"
      >
        {{ batchResolveButtonText }}
      </BaseButton>
      <CommentAgentMenu
        v-if="agents"
        :menu-id="agentMenuId"
        :open="agentMenuOpen && threadIdsForAgent.length > 0"
        :anchor="handOverButton"
        :choices="agents.choices"
        side="top"
        take-focus
        @select="emit('hand-over', { threadIds: threadIdsForAgent, agentId: $event })"
        @close="agentMenuOpen = false"
      />
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import type { DocumentCommentThread } from '@app/schemas';
import { BaseButton, IconButton, SegmentedTabs } from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import type {
  CommentAgentBatchEvent,
  CommentAgentDirectory,
  CommentAgentRetryEvent,
  CommentAgentRunStates,
} from '../definitions/commentAgents';
import type {
  CommentAuthorNameResolver,
  CommentDeleteEvent,
  CommentEditSubmitEvent,
  CommentListTab,
  CommentOpenConversationEvent,
  CommentReplySubmitEvent,
  CommentSetResolvedEvent,
} from '../definitions/commentUi';
import { listThreadIdsForAgent } from '../functions/commentAgentRuns';
import {
  listAgentRepliedThreadIds,
  partitionCommentThreads,
} from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import CommentAgentMenu from './CommentAgentMenu.vue';
import CommentThread from './CommentThread.vue';

const activeThreadId = defineModel<string | null>('activeThreadId', { default: null });
const tab = defineModel<CommentListTab>('tab', { default: 'unresolved' });

const props = withDefaults(
  defineProps<{
    readonly threads: readonly DocumentCommentThread[];
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly showClose?: boolean;
    readonly batchResolving?: boolean;
    readonly agents?: CommentAgentDirectory;
    readonly agentRuns?: CommentAgentRunStates;
  }>(),
  {
    nameAuthor: undefined,
    showClose: true,
    batchResolving: false,
    agents: undefined,
    agentRuns: undefined,
  },
);

const emit = defineEmits<{
  reveal: [threadId: string];
  close: [];
  reply: [payload: CommentReplySubmitEvent];
  edit: [payload: CommentEditSubmitEvent];
  delete: [payload: CommentDeleteEvent];
  'set-resolved': [payload: CommentSetResolvedEvent];
  'open-conversation': [payload: CommentOpenConversationEvent];
  'resolve-agent-replied': [threadIds: readonly string[]];
  'retry-agent': [payload: CommentAgentRetryEvent];
  'stop-agent': [threadId: string];
  'hand-over': [payload: CommentAgentBatchEvent];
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

const threadIdsForAgent = computed(() => (
  props.agents && props.agentRuns ? listThreadIdsForAgent(partitioned.value.unresolved, props.agentRuns) : []
));
const agentMenuId = `${useId()}-agents`;
const agentMenuOpen = ref(false);
const handOverRef = ref<HTMLElement | null>(null);
const handOverButton = computed(() => handOverRef.value?.querySelector('button') ?? null);

const handOverButtonText = computed(() => {
  const count = threadIdsForAgent.value.length;
  return message(count === 1 ? 'comments.agent.batch.one' : 'comments.agent.batch.many', { count });
});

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

// 解决、重新打开、删除后，那一条从眼前的页签移走，焦点跟着没了。接回列表，键盘能接着往下走，按 Esc 也还能关。
watch(currentThreads, async () => {
  const heldFocus = rootRef.value?.contains(document.activeElement);
  await nextTick();
  if (heldFocus && document.activeElement === document.body) focusPanel();
});

/** 焦点在展开的那条里时，Esc 由它自己收起，不会走到这里。 */
function handleEscape(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  event.stopPropagation();
  // 先收起眼前展开的，再关列表。展开的那条在另一个页签里时看不到，按 Esc 就是要关列表。
  if (currentThreads.value.some(thread => thread.id === activeThreadId.value)) activeThreadId.value = null;
  else emit('close');
}

function focusPanel(): void {
  rootRef.value?.focus({ preventScroll: true });
}

defineExpose({
  focusPanel,
});
</script>
