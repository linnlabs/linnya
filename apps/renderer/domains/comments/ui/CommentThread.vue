<!-- 一条评论讨论：支持收起/展开、解决/重开、原位修改、按权限显示更多菜单、Agent 标识与打开对话。 -->
<template>
  <article
    ref="rootRef"
    class="comment-thread"
    :class="[
      `comment-thread--${surface}`,
      {
        'is-open': open,
        'is-resolved': isResolved,
        'is-menu-open': openMenuCommentId === thread.id,
      },
    ]"
    @click="handleCardClick"
    @keydown.esc="handleEscape"
  >
    <p v-if="showAnchorBanner" class="comment-quote is-lost">
      <q class="comment-quote__text" :title="targetText">{{ targetText }}</q>
      <em class="comment-quote__status">{{ anchorStatusText }}</em>
    </p>

    <template v-if="!open">
      <div class="comment-thread__collapsed">
        <button
          ref="triggerRef"
          type="button"
          class="comment-thread__trigger"
          @click.stop="emit('open', thread.id)"
        >
          <div class="comment-thread__head">
            <div class="comment-thread__meta">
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
            </div>
          </div>
          <p class="comment-thread__excerpt">{{ collapsedExcerpt }}</p>
          <p v-if="lastReplySummary" class="comment-thread__summary">{{ lastReplySummary }}</p>
        </button>

        <div
          v-if="canResolve"
          class="comment-thread__tools comment-thread__tools--root comment-thread__tools--collapsed"
        >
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
            v-if="index === 0 && (canResolve || menuActions(item).length > 0)"
            class="comment-thread__tools comment-thread__tools--root"
          >
            <IconButton
              v-if="canResolve"
              size="sm"
              :label="resolveActionLabel"
              @click.stop="toggleResolved"
            >
              <UndoIcon v-if="isResolved" />
              <CheckmarkIcon v-else />
            </IconButton>
            <CommentActionMenu
              v-if="menuActions(item).length > 0"
              size="sm"
              :actions="menuActions(item)"
              @select="handleMenuAction(item, $event)"
              @open-change="handleMenuOpenChange(item.id, $event)"
            />
          </div>

          <div
            v-else-if="index > 0 && menuActions(item).length > 0"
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
            :submitting="effectiveEditSubmitting"
            :error="effectiveEditError"
            autofocus
            @submit="submitEdit(item.id, $event)"
            @cancel="cancelEdit"
          />
          <template v-else>
            <CommentMarkdownBody :markdown="item.body" />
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

      <CommentComposer
        v-if="canReply && compose"
        ref="replyComposerRef"
        v-model="replyDraft"
        class="comment-thread__composer"
        mode="reply"
        :submitting="effectiveReplySubmitting"
        :error="effectiveReplyError"
        @submit="submitReply"
        @cancel="emit('close', thread.id)"
      />
    </template>
  </article>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type {
  DocumentCommentAuthor,
  DocumentCommentLabel,
  DocumentCommentReply,
  DocumentCommentThread,
} from '@app/schemas';
import { IconButton } from '@linnya/renderer-ui';
import { CheckmarkIcon, LinnyaIcon, UndoIcon } from '@linnya/renderer-ui/icons';
import { useHistoryTime } from '@app/localization';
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
import {
  canReplyToThread,
  canResolveThread,
  DEFAULT_UI_COMMENT_ACTOR,
  listCommentMenuActions,
} from '../functions/commentPermissions';
import {
  commentFailureMessageKey,
  formatCommentAuthorName,
  getCommentConversationId,
  getLastCommentReply,
  isAgentCommentAuthor,
  resolveCommentTargetText,
  stripMarkdownToPlainText,
} from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import CommentActionMenu from './CommentActionMenu.vue';
import CommentComposer from './CommentComposer.vue';
import CommentMarkdownBody from './CommentMarkdownBody.vue';

const props = withDefaults(
  defineProps<{
    readonly thread: DocumentCommentThread;
    readonly open?: boolean;
    readonly surface?: CommentThreadSurface;
    readonly actor?: DocumentCommentAuthor;
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly compose?: boolean;
    /** 列表行自己已展示引用与失效原因时传入 false，避免重复显示。 */
    readonly showAnchorStatus?: boolean;
    readonly initialEditingCommentId?: string | null;
    readonly initialReplyDraft?: string;
    readonly replySubmitting?: boolean;
    readonly replyError?: string | null;
    readonly editSubmitting?: boolean;
    readonly editError?: string | null;
  }>(),
  {
    open: false,
    surface: 'card',
    actor: () => DEFAULT_UI_COMMENT_ACTOR,
    nameAuthor: undefined,
    compose: true,
    showAnchorStatus: true,
    initialEditingCommentId: null,
    initialReplyDraft: '',
    replySubmitting: false,
    replyError: null,
    editSubmitting: false,
    editError: null,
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
}>();

const { message, t } = useCommentsMessages();
const { historyTime, historyDateTime } = useHistoryTime();

const rootRef = ref<HTMLElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
const replyComposerRef = ref<{ focus: () => void } | null>(null);

const openMenuCommentId = ref<string | null>(null);

const replyDraft = ref(props.initialReplyDraft);
const localReplySubmitting = ref(false);
const localReplyError = ref<string | null>(null);

const editingCommentId = ref<string | null>(props.initialEditingCommentId);
const editDraft = ref(resolveInitialEditDraft(props.initialEditingCommentId, props.thread));
const localEditSubmitting = ref(false);
const localEditError = ref<string | null>(null);

const isResolved = computed(() => props.thread.resolvedAt !== null);
const canResolve = computed(() => canResolveThread(props.actor));
const canReply = computed(() => canReplyToThread(props.thread));

const messages = computed<readonly DocumentCommentReply[]>(() => [
  props.thread,
  ...props.thread.replies,
]);

const effectiveReplySubmitting = computed(() => props.replySubmitting || localReplySubmitting.value);
const effectiveReplyError = computed(() => props.replyError ?? localReplyError.value);
const effectiveEditSubmitting = computed(() => props.editSubmitting || localEditSubmitting.value);
const effectiveEditError = computed(() => props.editError ?? localEditError.value);

const resolveActionLabel = computed(() =>
  isResolved.value ? message('comments.action.reopen') : message('comments.action.resolve'),
);

const showAnchorBanner = computed(() => props.showAnchorStatus && props.thread.anchor !== 'current');
const anchorStatusText = computed(() => {
  if (props.thread.anchor === 'changed') return message('comments.anchor.changed');
  if (props.thread.anchor === 'deleted') return message('comments.anchor.deleted');
  return '';
});

const targetText = computed(() =>
  resolveCommentTargetText(props.thread.target, resolveLabelText),
);

const collapsedExcerpt = computed(() => stripMarkdownToPlainText(props.thread.body));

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
    if (!isOpen) {
      editingCommentId.value = null;
      localEditError.value = null;
      localEditSubmitting.value = false;
      openMenuCommentId.value = null;
    }
  },
);

watch(
  () => props.initialEditingCommentId,
  nextId => {
    editingCommentId.value = nextId;
    editDraft.value = resolveInitialEditDraft(nextId, props.thread);
  },
);

function resolveInitialEditDraft(
  commentId: string | null,
  thread: DocumentCommentThread,
): string {
  if (!commentId) return '';
  if (thread.id === commentId) return thread.body;
  return thread.replies.find(reply => reply.id === commentId)?.body ?? '';
}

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
  return listCommentMenuActions(props.thread, item, props.actor);
}

function conversationIdOf(item: DocumentCommentReply): string | null {
  return getCommentConversationId(item.author);
}

function formatSubmitError(result: Exclude<CommentSubmitFeedback, { readonly ok: true }>): string {
  if ('error' in result) return result.error;
  return message(commentFailureMessageKey(result.code));
}

function handleCardClick(): void {
  if (!props.open) emit('open', props.thread.id);
}

function handleEscape(event: KeyboardEvent): void {
  if (!props.open || event.isComposing || event.keyCode === 229) return;
  if (editingCommentId.value !== null) return;
  event.preventDefault();
  event.stopPropagation();
  emit('close', props.thread.id);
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
    editingCommentId.value = item.id;
    editDraft.value = item.body;
    localEditError.value = null;
    localEditSubmitting.value = false;
    return;
  }
  emit('delete', { threadId: props.thread.id, commentId: item.id });
}

function cancelEdit(): void {
  editingCommentId.value = null;
  editDraft.value = '';
  localEditError.value = null;
  localEditSubmitting.value = false;
}

function submitEdit(commentId: string, body: string): void {
  if (effectiveEditSubmitting.value) return;
  localEditSubmitting.value = true;
  localEditError.value = null;
  emit('edit', {
    threadId: props.thread.id,
    commentId,
    body,
    done: result => {
      localEditSubmitting.value = false;
      if (result.ok) {
        editingCommentId.value = null;
        editDraft.value = '';
        localEditError.value = null;
      } else {
        localEditError.value = formatSubmitError(result);
      }
    },
  });
}

function submitReply(body: string): void {
  if (effectiveReplySubmitting.value) return;
  localReplySubmitting.value = true;
  localReplyError.value = null;
  emit('reply', {
    threadId: props.thread.id,
    body,
    done: result => {
      localReplySubmitting.value = false;
      if (result.ok) {
        replyDraft.value = '';
        localReplyError.value = null;
      } else {
        localReplyError.value = formatSubmitError(result);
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

defineExpose({
  focusTrigger: () => triggerRef.value?.focus(),
  focusReply: () => replyComposerRef.value?.focus(),
});
</script>
