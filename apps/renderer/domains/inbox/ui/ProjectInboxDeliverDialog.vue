<!-- 只允许选择已有的项目对话，不把收件当成新会话的启动指令。 -->
<template>
  <Modal
    :is-visible="visible"
    :title="inboxMessage('inbox.deliver.title')"
    width="480px"
    min-height="auto"
    layer="alert"
    :close-on-overlay-click="false"
    @close="emit('cancel')"
  >
    <div class="project-inbox-deliver" data-testid="inbox-deliver-dialog">
      <p class="project-inbox-deliver__desc" data-testid="inbox-deliver-description">
        {{ inboxMessage('inbox.deliver.description') }}
      </p>

      <div v-if="item" class="project-inbox-deliver__item">
        <span class="project-inbox-deliver__label">{{ inboxMessage('inbox.deliver.itemLabel', { project: projectName }) }}</span>
        <span class="project-inbox-deliver__item-title">{{ item.title }}</span>
      </div>

      <div class="project-inbox-deliver__field">
        <span class="project-inbox-deliver__label">{{ inboxMessage('inbox.deliver.conversationLabel') }}</span>
        <p v-if="conversationsLoading" class="project-inbox-deliver__muted">
          {{ inboxMessage('inbox.deliver.loadingConversations') }}
        </p>
        <p
          v-else-if="conversationsError"
          class="project-inbox-deliver__error"
          role="alert"
        >
          {{ inboxMessage('inbox.deliver.conversationsLoadFailed') }}
          <LinkButton tone="accent" underline="hover" @click="emit('retry-conversations')">
            {{ inboxMessage('inbox.list.retry') }}
          </LinkButton>
        </p>
        <p
          v-else-if="conversations.length === 0"
          class="project-inbox-deliver__muted"
          data-testid="inbox-deliver-empty-conversations"
        >
          {{ inboxMessage('inbox.deliver.noConversations') }}
        </p>
        <CustomSelect
          v-else
          v-model="selectedConversationId"
          :options="conversationOptions"
          :disabled="submitting"
          :placeholder="inboxMessage('inbox.deliver.conversationPlaceholder')"
          :trigger-aria-label="inboxMessage('inbox.deliver.conversationLabel')"
          :search-placeholder="inboxMessage('inbox.deliver.conversationSearch')"
          searchable
          show-selected-checkmark
          use-portal-to-body
          option-label-overflow="ellipsis"
          data-testid="inbox-deliver-conversation-select"
        />
      </div>

      <p v-if="submitError" class="project-inbox-deliver__error" role="alert" data-testid="inbox-deliver-error">
        {{ submitError }}
      </p>
    </div>

    <template #footer>
      <div class="project-inbox-deliver__footer">
        <ActionButtons
          :primary-action-text="inboxMessage(submitting ? 'inbox.deliver.submitting' : 'inbox.deliver.confirm')"
          :secondary-action-text="inboxMessage('inbox.deliver.cancel')"
          :is-primary-action-disabled="submitting || !canConfirm"
          :is-secondary-action-disabled="submitting"
          :primary-button-attributes="{ id: 'inbox-deliver-confirm', class: 'project-inbox-deliver__confirm-btn' }"
          @primary-click="handleConfirm"
          @secondary-click="emit('cancel')"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { InboxItem } from '@app/schemas/inbox';
import { ActionButtons, CustomSelect, LinkButton, Modal } from '@linnya/renderer-ui';
import type { InboxConversationOption } from '../definitions/inbox';
import { buildInboxConversationSelectOptions } from '../functions/inboxPresentation';
import { useInboxLocalization } from './useInboxLocalization';

const props = defineProps<{
  readonly visible: boolean;
  readonly item: InboxItem | null;
  readonly projectName: string;
  readonly defaultConversationId: string | null;
  readonly conversations: readonly InboxConversationOption[];
  readonly conversationsLoading: boolean;
  readonly conversationsError: boolean;
  readonly submitting: boolean;
  readonly submitError: string;
}>();

const emit = defineEmits<{
  confirm: [conversationId: string];
  cancel: [];
  'retry-conversations': [];
}>();

const { inboxMessage } = useInboxLocalization();
const selectedConversationId = ref<string | null>(null);

function resolveInitialConversationId(): string | null {
  const availableIds = new Set(props.conversations.map(item => item.id));
  if (props.item?.conversation_id && availableIds.has(props.item.conversation_id)) {
    return props.item.conversation_id;
  }
  if (props.defaultConversationId && availableIds.has(props.defaultConversationId)) {
    return props.defaultConversationId;
  }
  // 项目第一条对话可能只是终端操作记录，不能替用户选择引用目标。
  return null;
}

watch(
  [() => props.visible, () => props.item?.id, () => props.conversations],
  ([visible]) => {
    if (!visible) {
      selectedConversationId.value = null;
      return;
    }
    const availableIds = new Set(props.conversations.map(item => item.id));
    if (selectedConversationId.value && availableIds.has(selectedConversationId.value)) {
      return;
    }
    selectedConversationId.value = resolveInitialConversationId();
  },
  { immediate: true },
);

const conversationOptions = computed(() => buildInboxConversationSelectOptions({
  conversations: props.conversations,
  selectedConversationId: selectedConversationId.value,
  allowClear: false,
  clearLabel: '',
  unavailableLabel: inboxMessage('inbox.settings.deliveryTargetUnavailable'),
}));

const canConfirm = computed(() => (
  selectedConversationId.value !== null
  && props.conversations.some(item => item.id === selectedConversationId.value)
));

function handleConfirm(): void {
  if (!canConfirm.value || !selectedConversationId.value) return;
  emit('confirm', selectedConversationId.value);
}
</script>
