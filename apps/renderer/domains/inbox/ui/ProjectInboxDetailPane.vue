<!-- 项目收件箱右侧详情栏：展示选中来件的摘要、元信息、安全外链与处理/交接操作。 -->
<template>
  <div
    :class="[DETAIL_PANE_CLASSES.root, 'project-inbox-detail']"
    data-testid="inbox-detail-pane"
  >
    <div v-if="!item" class="project-inbox-detail__empty" data-testid="inbox-detail-empty">
      {{ inboxMessage('inbox.detail.empty') }}
    </div>

    <template v-else>
      <header :class="[DETAIL_PANE_CLASSES.head, 'project-inbox-detail__head']">
        <div class="project-inbox-detail__heading">
          <h3 :class="[DETAIL_PANE_CLASSES.title, 'project-inbox-detail__title']" data-testid="inbox-detail-title">
            {{ item.title }}
          </h3>
          <div class="project-inbox-detail__badges">
            <span class="project-inbox-pill" :class="`is-${handledInfo.tone}`" data-testid="inbox-detail-handled-status">
              {{ handledInfo.text }}
            </span>
            <span class="project-inbox-pill" :class="`is-${directionInfo.tone}`">
              {{ directionInfo.text }}
            </span>
            <span class="project-inbox-pill" :class="`is-${deliveryInfo.tone}`" data-testid="inbox-detail-delivery-status">
              {{ deliveryInfo.text }}
            </span>
            <span
              v-if="item.read_at === null"
              class="project-inbox-pill is-accent"
              data-testid="inbox-detail-unread-badge"
            >
              {{ inboxMessage('inbox.list.unreadBadge') }}
            </span>
          </div>
        </div>
      </header>

      <div class="project-inbox-detail__actions">
        <BaseButton
          v-if="item.handled_at === null"
          variant="primary"
          size="sm"
          :disabled="mutating"
          data-testid="inbox-action-handle"
          @click="emit('handle', item.id)"
        >
          <template #icon><CheckmarkIcon /></template>
          {{ inboxMessage('inbox.action.handle') }}
        </BaseButton>
        <BaseButton
          v-else
          variant="secondary"
          size="sm"
          :disabled="mutating"
          data-testid="inbox-action-reopen"
          @click="emit('reopen', item.id)"
        >
          <template #icon><UndoIcon /></template>
          {{ inboxMessage('inbox.action.reopen') }}
        </BaseButton>

        <BaseButton
          variant="secondary"
          size="sm"
          :disabled="mutating"
          data-testid="inbox-action-deliver"
          @click="emit('open-deliver', item)"
        >
          <template #icon><LinnyaIcon /></template>
          {{ inboxMessage('inbox.action.deliver') }}
        </BaseButton>

        <BaseButton
          v-if="item.read_at === null"
          variant="ghost"
          size="sm"
          :disabled="mutating"
          data-testid="inbox-action-mark-read"
          @click="emit('mark-read', item.id)"
        >
          <template #icon><EyeIcon :visible="true" /></template>
          {{ inboxMessage('inbox.action.markRead') }}
        </BaseButton>

        <LinkButton
          v-if="safeUrl"
          tone="accent"
          underline="hover"
          class="project-inbox-detail__external-link"
          data-testid="inbox-open-source-url"
          @click="openOriginalUrl"
        >
          <template #icon><ExternalLinkIcon /></template>
          {{ inboxMessage('inbox.detail.openOriginal') }}
        </LinkButton>
      </div>

      <p v-if="actionError" class="project-inbox-detail__error" role="alert" data-testid="inbox-action-error">
        {{ actionError }}
      </p>

      <div :class="DETAIL_PANE_CLASSES.body">
        <section :class="DETAIL_PANE_CLASSES.section">
          <h4 :class="DETAIL_PANE_CLASSES.label">{{ inboxMessage('inbox.detail.summary') }}</h4>
          <p
            v-if="summaryText"
            class="project-inbox-detail__summary"
            data-testid="inbox-detail-summary"
          >
            {{ summaryText }}
          </p>
          <p v-else class="project-inbox-detail__muted">
            {{ inboxMessage('inbox.detail.noSummary') }}
          </p>
        </section>

        <section
          v-if="item.delivery !== 'none'"
          :class="DETAIL_PANE_CLASSES.section"
        >
          <p class="project-inbox-detail__delivery-note" data-testid="inbox-detail-delivery-note">
            {{ inboxMessage(
              item.delivery === 'pending'
                ? 'inbox.detail.deliveryPendingHint'
                : 'inbox.detail.deliveryDeliveredHint',
            ) }}
          </p>
        </section>

        <section :class="DETAIL_PANE_CLASSES.section">
          <h4 :class="DETAIL_PANE_CLASSES.label">{{ inboxMessage('inbox.detail.metaTitle') }}</h4>
          <dl class="project-inbox-detail__meta-grid">
            <div>
              <dt>{{ inboxMessage('inbox.detail.sender') }}</dt>
              <dd>{{ item.sender || inboxMessage('inbox.detail.senderUnknown') }}</dd>
            </div>
            <div>
              <dt>{{ inboxMessage('inbox.detail.source') }}</dt>
              <dd>{{ item.source }}</dd>
            </div>
            <div>
              <dt>{{ inboxMessage('inbox.detail.account') }}</dt>
              <dd>{{ item.account }}</dd>
            </div>
            <div>
              <dt>{{ inboxMessage('inbox.detail.occurredAt') }}</dt>
              <dd class="project-inbox-detail__tabular">{{ historyDateTime(item.occurred_at) }}</dd>
            </div>
            <div>
              <dt>{{ inboxMessage('inbox.detail.receivedAt') }}</dt>
              <dd class="project-inbox-detail__tabular">{{ historyDateTime(item.received_at) }}</dd>
            </div>
            <div>
              <dt>{{ inboxMessage('inbox.detail.readStatus') }}</dt>
              <dd class="project-inbox-detail__tabular">
                {{ item.read_at === null ? inboxMessage('inbox.detail.unread') : historyDateTime(item.read_at) }}
              </dd>
            </div>
            <div v-if="item.handled_at !== null">
              <dt>{{ inboxMessage('inbox.detail.handledAt') }}</dt>
              <dd class="project-inbox-detail__tabular">{{ historyDateTime(item.handled_at) }}</dd>
            </div>
            <div>
              <dt>{{ inboxMessage('inbox.detail.conversation') }}</dt>
              <dd class="project-inbox-detail__conversation-cell">
                <template v-if="item.conversation_id === null">
                  {{ inboxMessage('inbox.detail.conversationNone') }}
                </template>
                <template v-else-if="conversationTitle">
                  <LinkButton
                    v-if="canOpenConversation"
                    tone="accent"
                    underline="hover"
                    data-testid="inbox-detail-open-conversation"
                    @click="emit('open-conversation', item.conversation_id)"
                  >
                    {{ conversationTitle }}
                  </LinkButton>
                  <span v-else>{{ conversationTitle }}</span>
                </template>
                <template v-else>
                  {{ inboxMessage('inbox.detail.conversationUnavailable') }}
                </template>
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { InboxItem } from '@app/schemas/inbox';
import { BaseButton, DETAIL_PANE_CLASSES, LinkButton } from '@linnya/renderer-ui';
import {
  CheckmarkIcon,
  ExternalLinkIcon,
  EyeIcon,
  LinnyaIcon,
  UndoIcon,
} from '@linnya/renderer-ui/icons';
import { openExternalUrl } from '@/shared/utils/openExternalUrl';
import type { InboxConversationOption } from '../definitions/inbox';
import {
  presentInboxDelivery,
  presentInboxDirection,
  presentInboxHandledState,
  resolveInboxConversationTitle,
} from '../functions/inboxPresentation';
import { normalizeSafeExternalHttpUrl } from '../functions/inboxUrl';
import { useInboxLocalization } from './useInboxLocalization';

const props = defineProps<{
  readonly item: InboxItem | null;
  readonly conversations: readonly InboxConversationOption[];
  readonly mutating: boolean;
  readonly actionError: string;
  readonly canOpenConversation: boolean;
}>();

const emit = defineEmits<{
  'mark-read': [itemId: string];
  handle: [itemId: string];
  reopen: [itemId: string];
  'open-deliver': [item: InboxItem];
  'open-conversation': [conversationId: string];
}>();

const { inboxMessage } = useInboxLocalization();
const { historyDateTime } = useHistoryTime();

const summaryText = computed(() => props.item?.summary?.trim() ?? '');
const safeUrl = computed(() => normalizeSafeExternalHttpUrl(props.item?.url));
const handledInfo = computed(() => presentInboxHandledState(props.item?.handled_at ?? null, inboxMessage));
const directionInfo = computed(() => presentInboxDirection(props.item?.direction ?? 'incoming', inboxMessage));
const deliveryInfo = computed(() => presentInboxDelivery(props.item?.delivery ?? 'none', inboxMessage));
const conversationTitle = computed(() => (
  props.item ? resolveInboxConversationTitle(props.item.conversation_id, props.conversations) : null
));

function openOriginalUrl(): void {
  if (!safeUrl.value) return;
  void openExternalUrl(safeUrl.value);
}
</script>
