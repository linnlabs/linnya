<!-- 缺任务插件时占住“项目管理”页：说明需要哪个插件、数据还在。 -->
<template>
  <div class="project-overview__board-empty" role="status" data-testid="project-tasks-unavailable">
    <p class="project-overview__board-empty-text">
      {{ workspaceMessage(tasks.installed
        ? 'workspace.projectOverview.tasksUnavailable.enable'
        : 'workspace.projectOverview.tasksUnavailable.install', { plugin: tasks.plugin_name }) }}
    </p>
    <div class="project-overview__board-empty-actions">
      <BaseButton variant="tint" size="sm" @click="navigation.openPluginStore()">
        {{ workspaceMessage('workspace.projectOverview.tasksUnavailable.openPlugins') }}
      </BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import type { InactiveTasks } from '@/domains/workbench';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';

defineProps<{ readonly tasks: InactiveTasks }>();
const navigation = getWorkspaceNavigationPort();
const { workspaceMessage } = useWorkspaceLocalization();
</script>
