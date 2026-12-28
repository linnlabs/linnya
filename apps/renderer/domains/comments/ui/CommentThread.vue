<!-- 一条评论讨论：支持收起/展开、解决/重开、原位修改、按权限显示更多菜单、Agent 标识与打开对话。 -->
<template>
  <article
    ref="rootRef"
    :tabindex="open ? -1 : undefined"
    class="comment-thread"
    :class="[
      `comment-thread--${surface}`,
      {
        'is-open': open,
        'is-resolved': isResolved,
        'is-menu-open': openMenuCommentId === thread.id,
        'is-highlighted': highlighted,
      },
    ]"
    @click="handleCardClick"
    @keydown.esc="handleEscape"
  >
    <p v-if="targetShown" class="comment-quote" :class="{ 'is-lost': thread.anchor !== 'current' }">
      <q class="comment-quote__text" :title="targetText">{{ targetText }}</q>
      <em v-if="anchorStatusText" class="comment-quote__status">{{ anchorStatusText }}</em>
    </p>

    <template v-if="!open">
      <div class="comment-thread__collapsed">
        <button
          ref="triggerRef"
          type="button"
          class="comment-thread__trigger"
          aria-expanded="false"
        >
          <span class="comment-thread__head">
            <span class="comment-thread__meta">
              <LinnyaIcon
                v-if="isAgentCommentAuthor(thread.author)"
                class="comment-thread__agent-icon"
                aria-hidden="true"
              />
              <span class="comment-thread__author">{{ authorName(thread.author) }}</span>
              <time
                class="comment-thread__time"
                :datetime="toIsoString(thread.createdAt)"
                :title="historyDateTime(thread.createdAt)"
              >
                {{ historyTime(thread.createdAt) }}
              </time>
            </span>
          </span>
          <span class="comment-thread__excerpt">{{ collapsedExcerpt }}</span>
          <!-- 正在处理或没处理成时，这一行改说处理状态：它比“几条回复”更需要看到。 -->
          <span v-if="agentRun && agents" class="comment-thread__summary comment-thread__summary--agent">
            <CommentAgentMark :run="agentRun" aria-hidden="true" />
            <span class="comment-thread__summary-text">{{ formatCommentAgentRun(agentRun, agents, message) }}</span>
          </span>
          <span v-else-if="lastReplySummary" class="comment-thread__summary">{{ lastReplySummary }}</span>
        </button>

        <div class="comment-thread__tools comment-thread__tools--root comment-thread__tools--collapsed">
          <IconButton
            size="sm"
            :label="resolveActionLabel"
            @click.stop="toggleResolved"
          >
            <UndoIcon v-if="isResolved" />
            <CheckmarkIcon v-else />
          </IconButton>
        </div>
      </div>
    </template>

    <template v-else>
      <section
        v-for="(item, index) in messages"
        :key="item.id"
        class="comment-thread__message"
        :class="{
          'comment-thread__message--root': index === 0,
          'comment-thread__message--reply': index > 0,
          'is-menu-open': openMenuCommentId === item.id,
        }"
      >
        <header class="comment-thread__head">
          <div class="comment-thread__meta">
            <LinnyaIcon
              v-if="isAgentCommentAuthor(item.author)"
              class="comment-thread__agent-icon"
              aria-hidden="true"
            />
            <span class="comment-thread__author">{{ authorName(item.author) }}</span>
            <time
              class="comment-thread__time"
              :datetime="toIsoString(item.createdAt)"
              :title="historyDateTime(item.createdAt)"
            >
              {{ historyTime(item.createdAt) }}
            </time>
          </div>

          <div
            v-if="index === 0"
            class="comment-thread__tools comment-thread__tools--root"
          >
            <IconButton
              size="sm"
              :label="resolveActionLabel"
              @click.stop="toggleResolved"
            >
              <UndoIcon v-if="isResolved" />
              <CheckmarkIcon v-else />
            </IconButton>
            <CommentActionMenu
              size="sm"
              :actions="menuActions(item)"
              @select="handleMenuAction(item, $event)"
              @open-change="handleMenuOpenChange(item.id, $event)"
            />
          </div>

          <div
            v-else
            class="comment-thread__tools comment-thread__tools--reply"
          >
            <CommentActionMenu
              size="xs"
              :actions="menuActions(item)"
              @select="handleMenuAction(item, $event)"
              @open-change="handleMenuOpenChange(item.id, $event)"
            />
          </div>
        </header>

        <div class="comment-thread__body">
          <CommentComposer
            v-if="editingCommentId === item.id"
            v-model="editDraft"
            mode="edit"
            :initial-value="item.body"
            :submitting="editSubmitting"
            :error="editError"
            autofocus
            @submit="submitEdit(item.id, $event)"
            @cancel="cancelEdit"
          />
          <template v-else>
            <CommentMarkdownBody
              :markdown="item.body"
              :agents="item.author.kind === 'user' ? agents?.choices : undefined"
            />
            <div v-if="conversationIdOf(item)" class="comment-thread__links">
              <button
                type="button"
                class="comment-thread__link"
                @click.stop="openConversation(item)"
              >
                {{ message('comments.action.openConversation') }}
              </button>
            </div>
          </template>
        </div>
      </section>

      <CommentAgentStatus
        v-if="agentRun && agents"
        :run="agentRun"
        :agents="agents"
        @stop="emit('stop-agent', thread.id)"
        @retry="emit('retry-agent', { threadId: thread.id, agentId: agentRun.agentId })"
        @open-conversation="emit('open-conversation', { conversationId: $event, commentId: thread.id, threadId: thread.id })"
      />

      <CommentComposer
        v-if="canReply && compose"
        ref="replyComposerRef"
        v-model="replyDraft"
        class="comment-thread__composer"
        mode="reply"
        :submitting="replySubmitting"
        :error="replyError"
        :agents="canHandOver ? agents?.choices : undefined"
        @pick-agent="draftStore.setPickedAgent(thread.id, $event)"
        @submit="submitReply"
        @cancel="requestClose"
      />
    </template>
  </article>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type {
  DocumentCommentAuthor,
  DocumentCommentLabel,
  DocumentCommentReply,
  DocumentCommentThread,
} from '@app/schemas';
import { IconButton } from '@linnya/renderer-ui';
import { CheckmarkIcon, LinnyaIcon, UndoIcon } from '@linnya/renderer-ui/icons';
import { markdownToPlainText } from '@linnya/markdown-document-core/plain-text';
import { useHistoryTime } from '@app/localization';
import type {
  CommentAgentDirectory,
  CommentAgentRetryEvent,
  CommentAgentRunState,
} from '../definitions/commentAgents';
import type {
  CommentActionMenuKind,
  CommentAuthorNameResolver,
  CommentDeleteEvent,
  CommentEditSubmitEvent,
  CommentOpenConversationEvent,
  CommentReplySubmitEvent,
  CommentSetResolvedEvent,
  CommentSubmitFeedback,
  CommentThreadSurface,
} from '../definitions/commentUi';
import { formatCommentAgentRun, isCommentAgentRunUnderway } from '../functions/commentAgentRuns';
import { canReplyToThread, listCommentMenuActions } from '../functions/commentPermissions';
import {
  commentFailureMessageKey,
  formatCommentAuthorName,
  getCommentConversationId,
  getLastCommentReply,
  isAgentCommentAuthor,
  resolveCommentTargetText,
} from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import { useCommentDraftStore } from '../store/commentDraftStore';
import CommentActionMenu from './CommentActionMenu.vue';
import CommentAgentMark from './CommentAgentMark.vue';
import CommentAgentStatus from './CommentAgentStatus.vue';
import CommentComposer from './CommentComposer.vue';
import CommentMarkdownBody from './CommentMarkdownBody.vue';

const props = withDefaults(
  defineProps<{
    readonly thread: DocumentCommentThread;
    readonly open?: boolean;
    readonly surface?: CommentThreadSurface;
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly compose?: boolean;
    /** 总是写明评论说的是哪里，列表用。卡片就在原文旁边，只在原文对不上时才写。 */
    readonly showTarget?: boolean;
    /** 对应的内容标记正被鼠标停着。 */
    readonly highlighted?: boolean;
    /** 能交给哪些 Agent；接入方没有提供时，评论照常写，只是没有 @ 和处理状态。 */
    readonly agents?: CommentAgentDirectory;
    /** 这条讨论交给 Agent 之后的样子。 */
    readonly agentRun?: CommentAgentRunState;
  }>(),
  {
    open: false,
    surface: 'card',
    nameAuthor: undefined,
    compose: true,
    showTarget: false,
    highlighted: false,
    agents: undefined,
    agentRun: undefined,
  },
);

const emit = defineEmits<{
  open: [threadId: string];
  close: [threadId: string];
  reply: [payload: CommentReplySubmitEvent];
  edit: [payload: CommentEditSubmitEvent];
  delete: [payload: CommentDeleteEvent];
  'set-resolved': [payload: CommentSetResolvedEvent];
  'open-conversation': [payload: CommentOpenConversationEvent];
  'retry-agent': [payload: CommentAgentRetryEvent];
  'stop-agent': [threadId: string];
}>();

const { message, t } = useCommentsMessages();
const { historyTime, historyDateTime } = useHistoryTime();
const draftStore = useCommentDraftStore();

const rootRef = ref<HTMLElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
const replyComposerRef = ref<{ focus: () => void } | null>(null);

const openMenuCommentId = ref<string | null>(null);

// 仅当由当前讨论卡片自身触发打开或 Esc 关闭时才主动转移焦点；外部通过 prop 切换 open 时不抢焦点。
let pendingFocusOnOpen = false;
let pendingFocusOnClose = false;

const replyDraft = computed({
  get: () => draftStore.readDraft(props.thread.id),
  set: value => draftStore.setDraft(props.thread.id, value),
});
const replySubmitting = ref(false);
const replyError = ref<string | null>(null);

// 改到一半的文字和回复一样暂存：点到别处收起、列与弹出卡片互换、移到右侧列表都会重挂卡片。
const editingCommentId = computed(() => (
  [props.thread, ...props.thread.replies].find(item => draftStore.readEdit(item.id) !== null)?.id ?? null
));
const editDraft = computed({
  get: () => (editingCommentId.value ? draftStore.readEdit(editingCommentId.value) ?? '' : ''),
  set: value => {
    if (editingCommentId.value) draftStore.setEdit(editingCommentId.value, value);
  },
});
const editSubmitting = ref(false);
const editError = ref<string | null>(null);

const isResolved = computed(() => props.thread.resolvedAt !== null);
const canReply = computed(() => canReplyToThread(props.thread));
// 正在处理时再写一句只是普通回复，不弹名单，占位文字也不提。
const canHandOver = computed(() => !isCommentAgentRunUnderway(props.agentRun));

const messages = computed<readonly DocumentCommentReply[]>(() => [
  props.thread,
  ...props.thread.replies,
]);

const resolveActionLabel = computed(() =>
  isResolved.value ? message('comments.action.reopen') : message('comments.action.resolve'),
);

const targetShown = computed(() => props.showTarget || props.thread.anchor !== 'current');
const anchorStatusText = computed(() => {
  if (props.thread.anchor === 'changed') return message('comments.anchor.changed');
  if (props.thread.anchor === 'deleted') return message('comments.anchor.deleted');
  return '';
});

const targetText = computed(() =>
  resolveCommentTargetText(props.thread.target, resolveLabelText),
);

const collapsedExcerpt = computed(() => markdownToPlainText(props.thread.body));

const lastReplySummary = computed(() => {
  const last = getLastCommentReply(props.thread);
  if (!last) return null;
  const count = props.thread.replies.length;
  const key = count === 1 ? 'comments.summary.replyOne' : 'comments.summary.replies';
  return message(key, {
    count,
    author: authorName(last.author),
    time: historyTime(last.createdAt),
  });
});

watch(
  () => props.open,
  isOpen => {
    if (isOpen) {
      pendingFocusOnClose = false;
      if (pendingFocusOnOpen) {
        pendingFocusOnOpen = false;
        void nextTick(() => focusThread());
      }
      return;
    }
    pendingFocusOnOpen = false;
    editError.value = null;
    editSubmitting.value = false;
    openMenuCommentId.value = null;
    if (pendingFocusOnClose) {
      pendingFocusOnClose = false;
      void nextTick(() => focusTrigger());
    }
  },
);

function resolveLabelText(label: DocumentCommentLabel): string {
  if (typeof label === 'string') return label;
  return t({ key: label.key, fallback: label.fallback ?? label.key, params: label.params });
}

function authorName(author: DocumentCommentAuthor): string {
  return formatCommentAuthorName(author, {
    nameAuthor: props.nameAuthor,
    message,
  });
}

function toIsoString(timestamp: number): string {
  return new Date(timestamp).toISOString();
}

function menuActions(item: DocumentCommentReply): readonly CommentActionMenuKind[] {
  return listCommentMenuActions(item);
}

function conversationIdOf(item: DocumentCommentReply): string | null {
  return getCommentConversationId(item.author);
}

function formatSubmitError(result: Exclude<CommentSubmitFeedback, { readonly ok: true }>): string {
  if ('error' in result) return result.error;
  return message(commentFailureMessageKey(result.code));
}

function requestOpen(): void {
  pendingFocusOnOpen = true;
  emit('open', props.thread.id);
}

function requestClose(): void {
  pendingFocusOnClose = true;
  emit('close', props.thread.id);
}

/** 收起时整张卡片都能点开，包括按钮以外的边距和原文那一行；按钮上的点击和回车也从这里走，只打开一次。 */
function handleCardClick(): void {
  if (!props.open) requestOpen();
}

function handleEscape(event: KeyboardEvent): void {
  if (!props.open || event.isComposing || event.keyCode === 229) return;
  if (editingCommentId.value !== null) return;
  event.preventDefault();
  event.stopPropagation();
  requestClose();
}

function toggleResolved(): void {
  emit('set-resolved', { threadId: props.thread.id, resolved: !isResolved.value });
}

function handleMenuOpenChange(commentId: string, isOpen: boolean): void {
  if (isOpen) {
    openMenuCommentId.value = commentId;
  } else if (openMenuCommentId.value === commentId) {
    openMenuCommentId.value = null;
  }
}

function handleMenuAction(item: DocumentCommentReply, action: CommentActionMenuKind): void {
  if (action === 'edit') {
    if (editingCommentId.value) draftStore.clearEdit(editingCommentId.value);
    draftStore.setEdit(item.id, item.body);
    editError.value = null;
    editSubmitting.value = false;
    return;
  }
  emit('delete', { threadId: props.thread.id, commentId: item.id });
}

function cancelEdit(): void {
  if (editingCommentId.value) draftStore.clearEdit(editingCommentId.value);
  editError.value = null;
  editSubmitting.value = false;
  void nextTick(() => focusThread());
}

function submitEdit(commentId: string, body: string): void {
  if (editSubmitting.value) return;
  editSubmitting.value = true;
  editError.value = null;
  emit('edit', {
    threadId: props.thread.id,
    commentId,
    body,
    done: result => {
      editSubmitting.value = false;
      if (result.ok) {
        draftStore.clearEdit(commentId);
        editError.value = null;
        void nextTick(() => focusThread());
      } else {
        editError.value = formatSubmitError(result);
      }
    },
  });
}

function submitReply(body: string): void {
  if (replySubmitting.value) return;
  const threadId = props.thread.id;
  replySubmitting.value = true;
  replyError.value = null;
  emit('reply', {
    threadId,
    body,
    done: result => {
      replySubmitting.value = false;
      if (result.ok) {
        draftStore.clearDraft(threadId);
        replyError.value = null;
      } else {
        replyError.value = formatSubmitError(result);
      }
    },
  });
}

function openConversation(item: DocumentCommentReply): void {
  const conversationId = conversationIdOf(item);
  if (!conversationId) return;
  emit('open-conversation', {
    conversationId,
    commentId: item.id,
    threadId: props.thread.id,
  });
}

function focusThread(): void {
  rootRef.value?.focus({ preventScroll: true });
}

function focusTrigger(): void {
  triggerRef.value?.focus();
}

function focusReply(): void {
  replyComposerRef.value?.focus();
}

defineExpose({
  focusThread,
  focusTrigger,
  focusReply,
});
</script>
