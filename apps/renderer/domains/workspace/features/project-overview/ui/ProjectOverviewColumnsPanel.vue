<!--
  “显示的列”面板：放在工具条“显示的列”按钮（ToolbarMenuButton 的 panel 插槽）里。
  显示的列可拖动排序（也支持 Alt+↑/↓），点一下切换显示；名称列固定在最前，不在这里。
-->
<template>
  <VisibilityOrderPanel
    class="project-overview-columns"
    :items="panelItems"
    :heading="workspaceMessage('workspace.projectOverview.columns.heading')"
    :reset-label="workspaceMessage('workspace.projectOverview.columns.reset')"
    @toggle="id => emit('toggle', id)"
    @move="(id, targetId) => emit('move', id, targetId)"
    @reset="emit('reset')"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { VisibilityOrderPanel, type VisibilityOrderPanelItem } from '@/shared/visibility-order-panel';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import type { ProjectOverviewColumnId, ProjectOverviewLayout } from '../definitions/projectOverview';
import { projectOverviewColumnMessageKey } from '../functions/projectOverviewPresentation';

const props = defineProps<{
  layout: ProjectOverviewLayout;
}>();

const emit = defineEmits<{
  toggle: [id: ProjectOverviewColumnId];
  move: [id: ProjectOverviewColumnId, targetId: ProjectOverviewColumnId];
  reset: [];
}>();

const { workspaceMessage } = useWorkspaceLocalization();

const panelItems = computed<readonly VisibilityOrderPanelItem<ProjectOverviewColumnId>[]>(() => (
  props.layout.columns.map(column => ({
    id: column.id,
    label: workspaceMessage(projectOverviewColumnMessageKey(column.id)),
    visible: column.visible,
  }))
));
</script>
