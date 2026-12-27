<!-- 项目收件箱弹层：装配状态筛选页签、项目设置条、左右分栏列表/详情与对话引用确认框。 -->
<template>
  <Modal
    :is-visible="isVisible"
    :title="inboxMessage('inbox.title')"
    width="920px"
    max-width="94%"
    height="min(660px, 84vh)"
    max-height="84vh"
    scroll-mode="internal"
    @close="emit('close')"
  >
    <template #title-extra>
      <span class="project-inbox-scope" data-testid="inbox-modal-project-name">{{ displayProjectName }}</span>
    </template>

    <template #header-actions>
      <IconButton
        size="md"
        :label="inboxMessage('inbox.refresh')"
        :disabled="controller.loadState.value === 'loading'"
        data-testid="inbox-refresh"
        @click="controller.reload(false)"
      >
        <RefreshIcon />
      </IconButton>
    </template>

    <div class="project-inbox" data-testid="project-inbox-modal">
      <div class="project-inbox__bar">
        <SegmentedTabs
          :model-value="controller.statusFilter.value"
          :tabs="tabs"
          :aria-label="inboxMessage('inbox.tabs.label')"
          data-testid="inbox-status-tabs"
          @update:model-value="handleTabChange"
        />
      </div>

      <ProjectInboxSettingsBar
        :settings="controller.settings.value"
        :conversations="conversations"
        :conversations-loading="conversationsLoading"
        :disabled="controller.savingSettings.value"
        :error="controller.settingsError.value"
        @update-muted="controller.setMuted"
        @update-conversation="controller.setDeliveryConversation"
      />

      <p
        v-if="controller.targetMissing.value"
        class="project-inbox__notice"
        role="status"
        data-testid="inbox-target-missing"
      >
        {{ inboxMessage('inbox.list.targetMissing') }}
      </p>

      <div class="project-inbox__split">
        <ProjectInboxListPane
          :items="controller.items.value"
          :selected-item-id="controller.selectedItemId.value"
          :status-filter="controller.statusFilter.value"
          :load-state="controller.loadState.value"
          :load-error="controller.loadError.value"
          :load-more-error="controller.loadMoreError.value"
          :has-more="controller.nextCursor.value !== null"
          :loading-more="controller.loadingMore.value"
          @select="controller.selectItem"
          @retry="controller.reload(false)"
          @load-more="controller.loadMore"
        />

        <ProjectInboxDetailPane
          :item="controller.selectedItem.value"
          :conversations="conversations"
          :mutating="controller.mutatingItemId.value !== null"
          :action-error="controller.actionError.value"
          :can-open-conversation="canOpenConversation"
          @mark-read="controller.markRead"
          @handle="controller.handleItem"
          @reopen="controller.reopenItem"
          @open-deliver="openDeliverDialog"
          @open-conversation="emit('open-conversation', $event)"
        />
      </div>
    </div>
  </Modal>

  <ProjectInboxDeliverDialog
    :visible="deliverItemTarget !== null"
    :item="deliverItemTarget"
    :project-name="displayProjectName"
    :default-conversation-id="controller.settings.value.conversation_id"
    :conversations="conversations"
    :conversations-loading="conversationsLoading"
    :conversations-error="conversationsError"
    :submitting="controller.mutatingItemId.value !== null"
    :submit-error="deliverError"
    @confirm="confirmDeliver"
    @cancel="closeDeliverDialog"
    @retry-conversations="emit('retry-conversations')"
  />
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, toRef, watch } from 'vue';
import type { InboxItem } from '@app/schemas/inbox';
import { IconButton, Modal, SegmentedTabs, type SegmentedTabItem } from '@linnya/renderer-ui';
import { RefreshIcon } from '@linnya/renderer-ui/icons';
import type { InboxConversationOption, InboxStatusFilter } from '../definitions/inbox';
import { useProjectInboxController } from '../orchestration/useProjectInboxController';
import ProjectInboxDeliverDialog from './ProjectInboxDeliverDialog.vue';
import ProjectInboxDetailPane from './ProjectInboxDetailPane.vue';
import ProjectInboxListPane from './ProjectInboxListPane.vue';
import ProjectInboxSettingsBar from './ProjectInboxSettingsBar.vue';
import { useInboxLocalization } from './useInboxLocalization';
import '../styles/index.css';

const props = withDefaults(defineProps<{
  readonly isVisible: boolean;
  readonly projectId: string | null;
  readonly projectName?: string | null;
  readonly targetItemId?: string | null;
  readonly openSeq?: number;
  readonly conversations: readonly InboxConversationOption[];
  readonly conversationsLoading?: boolean;
  readonly conversationsError?: boolean;
  readonly canOpenConversation?: boolean;
}>(), {
  projectName: null,
  targetItemId: null,
  openSeq: 0,
  conversationsLoading: false,
  conversationsError: false,
  canOpenConversation: false,
});

const emit = defineEmits<{
  close: [];
  'target-consumed': [];
  'open-conversation': [conversationId: string];
  'retry-conversations': [];
}>();

const { inboxMessage } = useInboxLocalization();

const controller = useProjectInboxController({
  visible: toRef(props, 'isVisible'),
  projectId: toRef(props, 'projectId'),
  targetItemId: toRef(props, 'targetItemId'),
  openSeq: toRef(props, 'openSeq'),
  message: inboxMessage,
  onTargetConsumed: () => emit('target-consumed'),
});

const displayProjectName = computed(() => {
  const trimmed = props.projectName?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : inboxMessage('inbox.untitledProject');
});

const tabs = computed<readonly SegmentedTabItem[]>(() => [
  {
    id: 'pending',
    label: inboxMessage('inbox.tabs.pending'),
    count: controller.pendingCount.value,
  },
  {
    id: 'handled',
    label: inboxMessage('inbox.tabs.handled'),
  },
  {
    id: 'all',
    label: inboxMessage('inbox.tabs.all'),
  },
]);

function handleTabChange(nextId: string): void {
  if (nextId === 'pending' || nextId === 'handled' || nextId === 'all') {
    controller.setStatusFilter(nextId satisfies InboxStatusFilter);
  }
}

const deliverItemTarget = shallowRef<InboxItem | null>(null);
const deliverError = ref('');

function openDeliverDialog(item: InboxItem): void {
  deliverError.value = '';
  deliverItemTarget.value = item;
}

function closeDeliverDialog(): void {
  deliverItemTarget.value = null;
  deliverError.value = '';
}

async function confirmDeliver(conversationId: string): Promise<void> {
  const target = deliverItemTarget.value;
  if (!target) return;
  deliverError.value = '';
  const outcome = await controller.deliverItem(target.id, conversationId);
  if (outcome.ok) {
    closeDeliverDialog();
    return;
  }
  deliverError.value = outcome.error ?? '';
}

// 切换项目或关闭收件箱时立即关闭引用弹窗，避免把旧项目的来件带入新项目。
watch([() => props.isVisible, () => props.projectId], ([visible]) => {
  if (!visible || deliverItemTarget.value?.project_id !== props.projectId) {
    closeDeliverDialog();
  }
});
</script>
