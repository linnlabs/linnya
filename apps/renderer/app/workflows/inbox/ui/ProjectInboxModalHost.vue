<!--
  项目收件箱弹层的应用装配宿主：
  把 workspace 项目名、conversation 正式历史读端口与导航端口接入 `domains/inbox`，
  保持收件箱域不直接依赖 workspace、conversation 或 app/layout。
-->
<template>
  <ProjectInboxModal
    :is-visible="modalStore.visible"
    :project-id="modalStore.projectId"
    :project-name="projectName"
    :target-item-id="modalStore.targetItemId"
    :open-seq="modalStore.openSeq"
    :conversations="conversations"
    :conversations-loading="conversationsLoading"
    :conversations-error="conversationsError"
    :can-open-conversation="true"
    @close="modalStore.close()"
    @target-consumed="modalStore.clearTargetItem()"
    @open-conversation="handleOpenConversation"
    @retry-conversations="loadProjectConversations"
  />
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import type { NavigationScope } from '@/app/navigation';
import { useHistoryList } from '@/domains/conversation/history/list';
import { useConversationLocalization } from '@/domains/conversation/ui/useConversationLocalization';
import {
  ProjectInboxModal,
  useInboxModalStore,
  type InboxConversationOption,
} from '@/domains/inbox';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';

const modalStore = useInboxModalStore();
const projectsStore = useWorkspaceProjectsStore();
const historyList = useHistoryList();
const { conversationMessage } = useConversationLocalization();

const activeScope = computed<NavigationScope | null>(() => (
  modalStore.projectId ? { kind: 'project', projectId: modalStore.projectId } : null
));

const projectName = computed(() => {
  const projectId = modalStore.projectId;
  if (!projectId) return null;
  return projectsStore.projects.find(project => project.id === projectId)?.name ?? null;
});

const conversations = computed<readonly InboxConversationOption[]>(() => {
  const scope = activeScope.value;
  if (!scope) return [];
  const untitled = conversationMessage('conversation.sidebar.untitled');
  return historyList.getConversationsByScope(scope)
    .filter(item => item.project_id === modalStore.projectId)
    .map(item => ({
      id: item.conversation_id,
      title: item.title?.trim() || untitled,
    }));
});

const conversationsLoading = computed(() => (
  activeScope.value ? historyList.isLoadingByScope(activeScope.value) : false
));

const conversationsError = computed(() => (
  activeScope.value ? Boolean(historyList.errorByScope(activeScope.value)) : false
));

function loadProjectConversations(): void {
  const scope = activeScope.value;
  if (!scope) return;
  void historyList.loadScopeList(scope, {
    refresh: true,
    loadAll: true,
    limit: 100,
  });
}

watch(
  [() => modalStore.visible, () => modalStore.projectId],
  ([visible, projectId]) => {
    if (!visible || !projectId) return;
    loadProjectConversations();
  },
  { immediate: true },
);

function handleOpenConversation(conversationId: string): void {
  const projectId = modalStore.projectId;
  if (!projectId) return;
  modalStore.close();
  void getWorkspaceNavigationPort().openConversation({
    conversationId,
    scope: { kind: 'project', projectId },
  }).catch(error => {
    console.warn('[Inbox] 打开来件关联对话失败', { projectId, conversationId, error });
  });
}
</script>
