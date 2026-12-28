<!-- 嵌入总览分栏的来件详情容器：直接按 (projectId, itemId) 读取原件，并复用详情栏与送到对话弹窗。 -->
<template>
  <div class="inbox-embedded-detail" data-testid="inbox-embedded-detail">
    <SkeletonRows
      v-if="controller.loadState.value === 'loading'"
      :rows="4"
      :label="inboxMessage('inbox.detail.loading')"
    />

    <div
      v-else-if="controller.loadState.value === 'missing'"
      class="inbox-embedded-detail__state"
      role="status"
      data-testid="inbox-detail-unavailable"
    >
      <p>{{ inboxMessage('inbox.detail.unavailable') }}</p>
      <BaseButton variant="secondary" size="sm" data-testid="inbox-detail-return" @click="emit('close')">
        {{ inboxMessage('inbox.detail.return') }}
      </BaseButton>
    </div>

    <div
      v-else-if="controller.loadState.value === 'error'"
      class="inbox-embedded-detail__state"
      role="alert"
      data-testid="inbox-detail-error"
    >
      <p>{{ controller.loadError.value || inboxMessage('inbox.detail.loadFailed') }}</p>
      <div class="inbox-embedded-detail__state-actions">
        <BaseButton variant="secondary" size="sm" data-testid="inbox-detail-retry" @click="controller.reload()">
          {{ inboxMessage('inbox.list.retry') }}
        </BaseButton>
        <BaseButton variant="plain" size="sm" @click="emit('close')">
          {{ inboxMessage('inbox.detail.return') }}
        </BaseButton>
      </div>
    </div>

    <ProjectInboxDetailPane
      v-else-if="controller.item.value"
      :item="controller.item.value"
      :conversations="conversations"
      :conversations-loading="conversationsLoading"
      :mutating="controller.mutating.value"
      :action-error="controller.actionError.value"
      :can-open-conversation="canOpenConversation"
      :show-settings-action="showSettingsAction"
      @mark-read="controller.markRead"
      @handle="handleAction"
      @reopen="reopenAction"
      @open-deliver="openDeliverDialog"
      @open-conversation="emit('open-conversation', $event)"
      @open-settings="emit('open-settings')"
    />

    <ProjectInboxDeliverDialog
      :visible="deliverItemTarget !== null"
      :item="deliverItemTarget"
      :project-name="displayProjectName"
      :default-conversation-id="controller.settings.value.conversation_id"
      :conversations="conversations"
      :conversations-loading="conversationsLoading"
      :conversations-error="conversationsError"
      :submitting="controller.mutating.value"
      :submit-error="deliverError"
      @confirm="confirmDeliver"
      @cancel="closeDeliverDialog"
      @retry-conversations="emit('retry-conversations')"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, toRef, watch } from 'vue';
import type { InboxItem } from '@app/schemas/inbox';
import { BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import type { InboxConversationOption } from '../definitions/inbox';
import { useInboxItemDetail } from '../orchestration/useInboxItemDetail';
import ProjectInboxDeliverDialog from './ProjectInboxDeliverDialog.vue';
import ProjectInboxDetailPane from './ProjectInboxDetailPane.vue';
import { useInboxLocalization } from './useInboxLocalization';
import '../styles/index.css';

const props = withDefaults(defineProps<{
  readonly projectId: string;
  readonly itemId: string;
  readonly projectName?: string | null;
  readonly projectVisible: boolean;
  readonly conversations: readonly InboxConversationOption[];
  readonly conversationsLoading?: boolean;
  readonly conversationsError?: boolean;
  readonly canOpenConversation?: boolean;
  readonly showSettingsAction?: boolean;
}>(), {
  projectName: null,
  conversationsLoading: false,
  conversationsError: false,
  canOpenConversation: true,
  showSettingsAction: true,
});

const emit = defineEmits<{
  close: [];
  handled: [];
  reopened: [];
  mutated: [action: 'read' | 'handle' | 'reopen' | 'deliver', item: InboxItem];
  'open-conversation': [conversationId: string];
  'open-settings': [];
  'retry-conversations': [];
}>();

const { inboxMessage } = useInboxLocalization();

const controller = useInboxItemDetail({
  projectId: toRef(props, 'projectId'),
  itemId: toRef(props, 'itemId'),
  projectVisible: toRef(props, 'projectVisible'),
  message: inboxMessage,
  onMutated: (action, item) => emit('mutated', action, item),
});

const displayProjectName = computed(() => {
  const trimmed = props.projectName?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : inboxMessage('inbox.untitledProject');
});

const deliverItemTarget = shallowRef<InboxItem | null>(null);
const deliverError = ref('');

function openDeliverDialog(target: InboxItem): void {
  deliverError.value = '';
  deliverItemTarget.value = target;
}

function closeDeliverDialog(): void {
  deliverItemTarget.value = null;
  deliverError.value = '';
}

async function handleAction(): Promise<void> {
  const outcome = await controller.handleItem();
  if (outcome.ok) emit('handled');
}

async function reopenAction(): Promise<void> {
  const outcome = await controller.reopenItem();
  if (outcome.ok) emit('reopened');
}

async function confirmDeliver(conversationId: string): Promise<void> {
  if (!deliverItemTarget.value) return;
  deliverError.value = '';
  const outcome = await controller.deliverItem(conversationId);
  if (outcome.ok) {
    closeDeliverDialog();
    return;
  }
  deliverError.value = outcome.error ?? '';
}

// 切换项目或来件时立刻关闭送达确认弹窗，避免把旧条目的对话选择误提交到新条目。
watch([() => props.projectId, () => props.itemId], () => {
  closeDeliverDialog();
});
</script>
