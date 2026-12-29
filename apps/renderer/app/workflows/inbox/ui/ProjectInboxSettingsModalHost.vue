<!--
  项目来件设置弹窗的应用装配宿主：
  把 workspace 项目目录与 conversation 正式历史读端口接入 `domains/inbox`，
  保持 inbox 域不反向依赖 workspace、conversation 或 app/layout。
-->
<template>
  <ProjectInboxSettingsModal
    :is-visible="modalStore.visible"
    :project-id="activeProjectId"
    :projects="projects"
    :conversations="conversations"
    :conversations-loading="conversationsLoading"
    @close="modalStore.close()"
    @select-project="handleSelectProject"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { NavigationScope } from '@/app/navigation';
import { useHistoryList } from '@/domains/conversation/history/list';
import { useConversationLocalization } from '@/domains/conversation/ui/useConversationLocalization';
import {
  ProjectInboxSettingsModal,
  useInboxSettingsModalStore,
  type InboxConversationOption,
  type InboxOverviewProject,
} from '@/domains/inbox';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';

const modalStore = useInboxSettingsModalStore();
const projectsStore = useWorkspaceProjectsStore();
const historyList = useHistoryList();
const { conversationMessage } = useConversationLocalization();

const selectedProjectId = ref<string | null>(null);

const projects = computed<readonly InboxOverviewProject[]>(() => (
  projectsStore.projects.map(project => ({
    project_id: project.id,
    name: project.name,
  }))
));

const activeProjectId = computed<string | null>(() => {
  const candidate = selectedProjectId.value ?? modalStore.projectId;
  if (candidate && projects.value.some(project => project.project_id === candidate)) {
    return candidate;
  }
  return projects.value[0]?.project_id ?? null;
});

const activeScope = computed<NavigationScope | null>(() => (
  activeProjectId.value ? { kind: 'project', projectId: activeProjectId.value } : null
));

const conversations = computed<readonly InboxConversationOption[]>(() => {
  const scope = activeScope.value;
  if (!scope || !activeProjectId.value) return [];
  const untitled = conversationMessage('conversation.sidebar.untitled');
  return historyList.getConversationsByScope(scope)
    .filter(item => item.project_id === activeProjectId.value)
    .map(item => ({
      id: item.conversation_id,
      title: item.title?.trim() || untitled,
    }));
});

const conversationsLoading = computed(() => (
  activeScope.value ? historyList.isLoadingByScope(activeScope.value) : false
));

watch(
  [() => modalStore.visible, () => modalStore.projectId, () => modalStore.openSeq],
  ([visible, projectId]) => {
    selectedProjectId.value = visible ? projectId : null;
  },
  { immediate: true },
);

watch(
  [() => modalStore.visible, activeScope],
  ([visible, scope]) => {
    if (!visible || !scope) return;
    void historyList.loadScopeList(scope, {
      refresh: true,
      loadAll: true,
      limit: 100,
    });
  },
  { immediate: true },
);

function handleSelectProject(projectId: string): void {
  selectedProjectId.value = projectId;
}
</script>
