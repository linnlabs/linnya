<!-- 同一处多条评论的单行列表卡片：点哪行原地展开，同时只展开一条，超过四条收起为“还有 N 条”；正在写的一条按位置插在中间。 -->
<template>
  <section
    class="comment-group"
    :class="[`comment-group--${surface}`, { 'is-raised': hasActiveThread || draftIndex !== null }]"
    :aria-label="message('comments.group.ariaLabel', { count: threads.length })"
  >
    <template v-for="(thread, index) in view.visible" :key="thread.id">
      <div v-if="index === draftIndex" class="comment-group__draft">
        <slot name="draft" />
      </div>
      <div
        v-if="activeThreadId === thread.id"
        class="comment-group__expanded"
        @mouseenter="emit('hover-thread', thread.id)"
        @mouseleave="emit('hover-thread', null)"
      >
        <CommentThread
          ref="expandedThreadRef"
          :thread="thread"
          open
          surface="inline"
          :name-author="nameAuthor"
          :agents="agents"
          :agent-run="agentRuns?.get(thread.id)"
          :compose="compose"
          @close="handleClose(thread.id)"
          @reply="emit('reply', $event)"
          @edit="emit('edit', $event)"
          @delete="emit('delete', $event)"
          @set-resolved="emit('set-resolved', $event)"
          @open-conversation="emit('open-conversation', $event)"
          @retry-agent="emit('retry-agent', $event)"
          @stop-agent="emit('stop-agent', $event)"
        />
      </div>

      <button
        v-else
        :ref="el => bindRowRef(thread.id, el)"
        type="button"
        class="comment-group__row"
        :class="{ 'is-highlighted': highlightedThreadIds?.has(thread.id) }"
        aria-expanded="false"
        :data-thread-id="thread.id"
        @click.stop="selectThread(thread.id)"
        @mouseenter="emit('hover-thread', thread.id)"
        @mouseleave="emit('hover-thread', null)"
      >
        <span class="comment-group__row-text">{{ markdownToPlainText(thread.body) }}</span>
        <LinnyaIcon
          v-if="isAgentCommentAuthor(thread.author)"
          class="comment-group__row-agent"
          aria-hidden="true"
        />
        <span v-if="thread.replies.length > 0" class="comment-group__row-count">
          {{ thread.replies.length }}
        </span>
        <CommentAgentMark
          v-if="agents"
          :run="agentRuns?.get(thread.id)"
          role="img"
          :aria-label="runLabel(thread.id)"
          :data-linnya-tooltip="runLabel(thread.id)"
        />
      </button>
    </template>

    <div v-if="draftIndex !== null && draftIndex >= view.visible.length" class="comment-group__draft">
      <slot name="draft" />
    </div>

    <button
      v-if="view.hiddenCount > 0"
      type="button"
      class="comment-group__fold"
      aria-expanded="false"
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
import { markdownToPlainText } from '@linnya/markdown-document-core/plain-text';
import type {
  CommentAgentDirectory,
  CommentAgentRetryEvent,
  CommentAgentRunStates,
} from '../definitions/commentAgents';
import type {
  CommentAuthorNameResolver,
  CommentDeleteEvent,
  CommentEditSubmitEvent,
  CommentOpenConversationEvent,
  CommentReplySubmitEvent,
  CommentSetResolvedEvent,
  CommentThreadSurface,
} from '../definitions/commentUi';
import { formatCommentAgentRun } from '../functions/commentAgentRuns';
import {
  COMMENT_GROUP_FOLD_LIMIT,
  isAgentCommentAuthor,
  resolveVisibleGroupThreads,
} from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import CommentAgentMark from './CommentAgentMark.vue';
import CommentThread from './CommentThread.vue';

const activeThreadId = defineModel<string | null>('activeThreadId', { default: null });
/** 用户是否点开了“还有 N 条”。滚出视野会卸载的接入方要自己记着，否则回来时又收起、位置跳动。 */
const expandedAll = defineModel<boolean>('expanded', { default: false });

const props = withDefaults(
  defineProps<{
    readonly threads: readonly DocumentCommentThread[];
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly compose?: boolean;
    /** 放进弹出卡片时用 `inline`，外壳由弹出卡片画。 */
    readonly surface?: CommentThreadSurface;
    /** 对应的内容标记正被鼠标停着，那一行跟着加深。 */
    readonly highlightedThreadIds?: ReadonlySet<string>;
    /** 正在写的一条排第几，由 `draft` 插槽给输入框；没有在写时为 null。 */
    readonly draftIndex?: number | null;
    readonly agents?: CommentAgentDirectory;
    /** 整份文档的处理状态；只读这一组的几条，别处变化不会让它重画。 */
    readonly agentRuns?: CommentAgentRunStates;
  }>(),
  {
    nameAuthor: undefined,
    compose: true,
    surface: 'card',
    highlightedThreadIds: undefined,
    draftIndex: null,
    agents: undefined,
    agentRuns: undefined,
  },
);

const emit = defineEmits<{
  'hover-thread': [threadId: string | null];
  reply: [payload: CommentReplySubmitEvent];
  edit: [payload: CommentEditSubmitEvent];
  delete: [payload: CommentDeleteEvent];
  'set-resolved': [payload: CommentSetResolvedEvent];
  'open-conversation': [payload: CommentOpenConversationEvent];
  'retry-agent': [payload: CommentAgentRetryEvent];
  'stop-agent': [threadId: string];
}>();

const { message } = useCommentsMessages();
const expandedThreadRef = ref<InstanceType<typeof CommentThread> | InstanceType<typeof CommentThread>[] | null>(null);
const rowElements = new Map<string, HTMLButtonElement>();

// 仅当由本组件内的行触发打开或 Esc 关闭时转移焦点；外部修改 activeThreadId 时不抢焦点。
let pendingFocusExpandedId: string | null = null;
let pendingReturnFocusId: string | null = null;

const view = computed(() =>
  resolveVisibleGroupThreads(props.threads, activeThreadId.value, expandedAll.value),
);

const hasActiveThread = computed(
  () =>
    activeThreadId.value !== null &&
    props.threads.some(thread => thread.id === activeThreadId.value),
);

function focusExpandedThread(): void {
  const current = expandedThreadRef.value;
  if (Array.isArray(current)) {
    current[0]?.focusThread();
    return;
  }
  current?.focusThread();
}

// 正在写的一条落在收起的部分里时，先全部展开，才看得出它排在哪两条之间。
watch(
  () => props.draftIndex,
  index => {
    if (index !== null && index > COMMENT_GROUP_FOLD_LIMIT) expandedAll.value = true;
  },
  { immediate: true },
);

// 选中项原本在收起部分里时记住已展开，后续合上它不会突然缩回导致位置跳动。
watch(
  activeThreadId,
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

/** 单行里放不下文字，记号的提示写明是哪一种。 */
function runLabel(threadId: string): string | undefined {
  const run = props.agentRuns?.get(threadId);
  return run && props.agents ? formatCommentAgentRun(run, props.agents, message) : undefined;
}

function bindRowRef(threadId: string, element: Element | ComponentPublicInstance | null): void {
  if (element instanceof HTMLButtonElement) {
    rowElements.set(threadId, element);
  } else {
    rowElements.delete(threadId);
  }
}

function selectThread(threadId: string): void {
  pendingFocusExpandedId = threadId;
  activeThreadId.value = threadId;
}

function handleClose(threadId: string): void {
  pendingReturnFocusId = threadId;
  activeThreadId.value = null;
}

function expandHidden(): void {
  const firstHiddenId = props.threads[COMMENT_GROUP_FOLD_LIMIT]?.id ?? null;
  expandedAll.value = true;
  if (firstHiddenId) {
    void nextTick(() => rowElements.get(firstHiddenId)?.focus());
  }
}
</script>
