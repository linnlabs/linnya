import { computed, ref } from 'vue';
import { findUserAgentDirectoryPort } from '@/domains/conversation/features/user-agents';
import type { Project } from '@/domains/workspace/store';
import { countAgentsOnlyInProject } from '@/app/workflows/user-agent-directory/functions/countAgentsOnlyInProject';
import { isProjectDeleteDisabled } from '@/domains/workspace/ui/sidebar';
import type { WorkspaceMessageResolver } from '@/domains/workspace/definitions/workspaceMessages';

interface UseWorkspaceSidebarProjectDeleteOptions {
  getProjects: () => Project[];
  deleteProject: (projectId: string) => Promise<void>;
  /** 项目里等用户处理的件数。项目连同多维表格一起删，任务也算在内。 */
  countNeeds: (projectId: string) => number;
  workspaceMessage: WorkspaceMessageResolver;
}

export function useSidebarProjectDelete(options: UseWorkspaceSidebarProjectDeleteOptions) {
  const showDeleteProjectDialog = ref(false);
  const pendingDeleteProjectId = ref<string | null>(null);
  const pendingDeleteProjectName = ref('');

  const onlyProjectAgentCount = computed(() => {
    const projectId = pendingDeleteProjectId.value;
    if (!projectId) return 0;
    return countAgentsOnlyInProject(findUserAgentDirectoryPort().agents.value, projectId);
  });

  const deleteDialogMessage = computed(() => {
    const base = pendingDeleteProjectName.value
      ? options.workspaceMessage('workspace.sidebar.project.delete.messageWithName', {
          projectName: pendingDeleteProjectName.value,
        })
      : options.workspaceMessage('workspace.sidebar.project.delete.messageWithoutName');
    if (onlyProjectAgentCount.value === 0) return base;
    return base + options.workspaceMessage('workspace.sidebar.project.delete.agentsOnlyInProject', {
      count: onlyProjectAgentCount.value,
    });
  });

  const deleteDialogRisk = computed(() => {
    const count = pendingDeleteProjectId.value ? options.countNeeds(pendingDeleteProjectId.value) : 0;
    return count > 0 ? options.workspaceMessage('workspace.sidebar.project.delete.needs', { count }) : '';
  });

  async function handleDeleteProject(projectId: string): Promise<void> {
    const project = options.getProjects().find((item) => item.id === projectId);
    if (!project) return;
    if (isProjectDeleteDisabled(project)) return;

    pendingDeleteProjectId.value = projectId;
    pendingDeleteProjectName.value = project.name;
    showDeleteProjectDialog.value = true;
  }

  async function handleConfirmDeleteProject(): Promise<void> {
    const projectId = pendingDeleteProjectId.value;
    if (!projectId) {
      showDeleteProjectDialog.value = false;
      return;
    }

    // 删除可能等待运行结束；确认即收起弹窗并消费意图，避免重复点击提交同一删除。
    resetDeleteDialog();
    await options.deleteProject(projectId);
  }

  function handleCancelDeleteProject(): void {
    resetDeleteDialog();
  }

  function resetDeleteDialog(): void {
    showDeleteProjectDialog.value = false;
    pendingDeleteProjectId.value = null;
    pendingDeleteProjectName.value = '';
  }

  return {
    showDeleteProjectDialog,
    deleteDialogMessage,
    deleteDialogRisk,
    handleDeleteProject,
    handleConfirmDeleteProject,
    handleCancelDeleteProject,
  };
}
