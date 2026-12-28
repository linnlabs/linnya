<!--
  apps/renderer/app/pages/ScheduledTasksPage/ScheduledTasksPage.vue

  定时任务与项目自动化页面：装配 scheduled-tasks 整页视图，
  通过 slot 接入 inbox 域的“来件登记”管理区块，并把项目列表与对话导航接到 app 层。
-->
<template>
  <ScheduledTasksView
    :entry="scene"
    @open-conversation="handleOpenConversation"
  >
    <template #after-list="{ active }">
      <InboxRegistrationSection
        :project-id="scene.projectId"
        :projects="projectOptions"
        :active="active"
        @open-original="openOriginal"
      />
    </template>
  </ScheduledTasksView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import {
  InboxRegistrationSection,
  type InboxRegistrationProjectOption,
} from '@/domains/inbox/registration';
import { ScheduledTasksView } from '@/domains/scheduled-tasks';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';

defineProps<{
  scene: { readonly projectId: string | null; readonly scheduledTaskId: string | null; readonly visit: number };
}>();

const projectsStore = useWorkspaceProjectsStore();

// 只向下传递最小项目选项，避免来件登记特性直接依赖 workspace domain。
const projectOptions = computed<readonly InboxRegistrationProjectOption[]>(() =>
  projectsStore.projects.map(project => ({
    id: project.id,
    name: project.name,
  })),
);

function openOriginal(projectId: string, inboxItemId: string): void {
  void getWorkspaceNavigationPort().openWorkbench({ projectId, inboxItemId, needKind: null });
}

function handleOpenConversation(projectId: string, conversationId: string): void {
  void getWorkspaceNavigationPort().openConversation({
    conversationId,
    scope: { kind: 'project', projectId },
  });
}
</script>
