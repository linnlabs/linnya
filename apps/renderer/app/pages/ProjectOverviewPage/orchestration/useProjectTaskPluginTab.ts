import { computed, type Ref } from 'vue';
import type { ProjectOverviewExtensionTab } from '@/domains/workspace/features/project-overview/definitions/projectConversations';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import { findInactiveTasks, useWorkbenchStore } from '@/domains/workbench';

const TAB_ID = 'plugin:tasks-unavailable' as const;

/**
 * 任务插件停用或卸载后，它贡献的“项目管理”页跟着消失。项目里还有任务表时保留这个页签，
 * 说明内容没有丢、需要哪个插件；没有任务表的项目不出现。
 */
export function useProjectTaskPluginTab(projectId: Ref<string>) {
  const workbench = useWorkbenchStore();
  const { workspaceMessage } = useWorkspaceLocalization();
  const inactiveTasks = computed(() => findInactiveTasks(
    (workbench.summary?.projects ?? []).filter(project => project.project_id === projectId.value),
  ));
  const taskPluginTabs = computed<ProjectOverviewExtensionTab[]>(() => inactiveTasks.value
    ? [{ id: TAB_ID, label: workspaceMessage('workspace.projectOverview.tasksUnavailable.tab'), count: null }] : []);
  return { inactiveTasks, taskPluginTabs, taskPluginTabId: TAB_ID };
}
