<!-- 项目收件箱的顶部轻量配置条：当前项目默认送达目标（允许清除）与静音提醒开关。 -->
<template>
  <section class="project-inbox-settings" data-testid="inbox-settings-bar">
    <div class="project-inbox-settings__row">
      <div class="project-inbox-settings__target">
        <span class="project-inbox-settings__label">
          {{ inboxMessage('inbox.settings.deliveryTarget') }}
        </span>
        <CustomSelect
          class="project-inbox-settings__select"
          :model-value="selectValue"
          :options="conversationOptions"
          :disabled="disabled || conversationsLoading"
          :placeholder="inboxMessage('inbox.settings.deliveryTargetPlaceholder')"
          :trigger-aria-label="inboxMessage('inbox.settings.deliveryTargetAria')"
          :search-placeholder="inboxMessage('inbox.settings.deliveryTargetSearch')"
          searchable
          show-selected-checkmark
          use-portal-to-body
          option-label-overflow="ellipsis"
          min-width="240px"
          data-testid="inbox-settings-conversation"
          @update:model-value="handleConversationSelect"
        />
        <LinkButton
          v-if="settings.conversation_id !== null"
          tone="muted"
          underline="hover"
          class="project-inbox-settings__clear"
          :disabled="disabled"
          data-testid="inbox-settings-clear-conversation"
          @click="emit('update-conversation', null)"
        >
          {{ inboxMessage('inbox.settings.deliveryTargetClear') }}
        </LinkButton>
      </div>

      <div class="project-inbox-settings__mute">
        <Switch
          :model-value="settings.muted"
          :ariaLabel="inboxMessage('inbox.settings.muteAria')"
          :disabled="disabled"
          data-testid="inbox-settings-mute"
          @update:model-value="emit('update-muted', $event)"
        >
          {{ inboxMessage('inbox.settings.mute') }}
        </Switch>
      </div>
    </div>

    <p v-if="error" class="project-inbox-settings__error" role="alert" data-testid="inbox-settings-error">
      {{ error }}
    </p>
    <p v-else class="project-inbox-settings__hint">
      {{ inboxMessage('inbox.settings.deliveryTargetHint') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CustomSelect, LinkButton, Switch } from '@linnya/renderer-ui';
import type { InboxConversationOption, InboxSettings } from '../definitions/inbox';
import {
  buildInboxConversationSelectOptions,
  INBOX_CLEAR_CONVERSATION_VALUE,
} from '../functions/inboxPresentation';
import { useInboxLocalization } from './useInboxLocalization';

const props = defineProps<{
  readonly settings: InboxSettings;
  readonly conversations: readonly InboxConversationOption[];
  readonly conversationsLoading: boolean;
  readonly disabled: boolean;
  readonly error: string;
}>();

const emit = defineEmits<{
  'update-muted': [muted: boolean];
  'update-conversation': [conversationId: string | null];
}>();

const { inboxMessage } = useInboxLocalization();

const selectValue = computed(() => props.settings.conversation_id ?? INBOX_CLEAR_CONVERSATION_VALUE);

const conversationOptions = computed(() => buildInboxConversationSelectOptions({
  conversations: props.conversations,
  selectedConversationId: props.settings.conversation_id,
  allowClear: true,
  clearLabel: inboxMessage('inbox.settings.deliveryTargetNone'),
  unavailableLabel: inboxMessage('inbox.settings.deliveryTargetUnavailable'),
}));

function handleConversationSelect(value: string | null): void {
  const nextConversationId = !value || value === INBOX_CLEAR_CONVERSATION_VALUE ? null : value;
  if (nextConversationId === props.settings.conversation_id) return;
  emit('update-conversation', nextConversationId);
}
</script>
