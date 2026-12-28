<!--
  总览「等你处理」内嵌来件详情的页面装配层：
  按当前来件的所属项目读取该项目已有 Linnya 对话、转发打开对话与项目来件设置动作，
  保持 workbench 域与 inbox 域互不引用。
-->
<template>
  <InboxItemDetail
    :project-id="projectId"
    :item-id="itemId"
    :project-name="projectName"
    :project-visible="projectVisible"
    :conversations="conversations"
    :conversations-loading="conversationsLoading"
    :conversations-error="conversationsError"
    :can-open-conversation="true"
    :show-settings-action="projectVisible"
    @close="emit('close')"
    @handled="emit('handled')"
    @mutated="handleMutated"
    @open-conversation="handleOpenConversation"
    @open-settings="handleOpenSettings"
    @retry-conversations="loadProjectConversations"
  />
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import type { NavigationScope } from '@/app/navigation';
import { useWorkbenchReturnStore } from '@/app/layout/store/workbenchReturnStore';
import { useHistoryList } from '@/domains/conversation/history/list';
import { useConversationLocalization } from '@/domains/conversation/ui/useConversationLocalization';
import {
  InboxItemDetail,
  useInboxSettingsModalStore,
  type InboxConversationOption,
} from '@/domains/inbox';
import { refreshWorkbench } from '@/domains/workbench';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';

const props = defineProps<{
  readonly projectId: string;
  readonly itemId: string;
  readonly projectName: string | null;
  readonly projectVisible: boolean;
}>();

const emit = defineEmits<{
  close: [];
  handled: [];
}>();

const historyList = useHistoryList();
const { conversationMessage } = useConversationLocalization();
const settingsModal = useInboxSettingsModalStore();
const returnStore = useWorkbenchReturnStore();

const scope = computed<NavigationScope>(() => ({ kind: 'project', projectId: props.projectId }));

const conversations = computed<readonly InboxConversationOption[]>(() => {
  if (!props.projectVisible) return [];
  const untitled = conversationMessage('conversation.sidebar.untitled');
  return historyList.getConversationsByScope(scope.value)
    .filter(item => item.project_id === props.projectId)
    .map(item => ({
      id: item.conversation_id,
      title: item.title?.trim() || untitled,
    }));
});

const conversationsLoading = computed(() => (
  props.projectVisible ? historyList.isLoadingByScope(scope.value) : false
));

const conversationsError = computed(() => (
  props.projectVisible ? Boolean(historyList.errorByScope(scope.value)) : false
));

function loadProjectConversations(): void {
  if (!props.projectVisible) return;
  void historyList.loadScopeList(scope.value, {
    refresh: true,
    loadAll: true,
    limit: 100,
  });
}

// 仅在所属项目可见后按该项目读取对话列表，不提前把其他项目对话混入选择器。
watch(
  [() => props.projectId, () => props.projectVisible],
  ([, visible]) => {
    if (visible) loadProjectConversations();
  },
  { immediate: true },
);

function handleMutated(action: 'read' | 'handle' | 'reopen' | 'deliver'): void {
  if (action === 'handle' || action === 'reopen') {
    void refreshWorkbench();
  }
}

function handleOpenConversation(conversationId: string): void {
  returnStore.markDeparture();
  void getWorkspaceNavigationPort().openConversation({
    conversationId,
    scope: scope.value,
  }).catch(error => {
    console.warn('[WorkbenchInboxDetail] 打开来件关联对话失败', {
      projectId: props.projectId,
      conversationId,
      error,
    });
  });
}

function handleOpenSettings(): void {
  settingsModal.open({ projectId: props.projectId });
}
</script>
