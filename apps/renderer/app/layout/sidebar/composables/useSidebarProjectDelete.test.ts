import { computed } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  registerUserAgentDirectoryPort,
  type UserAgentDirectoryPort,
} from '@/domains/conversation/features/user-agents';
import type { Project } from '@/domains/workspace/definitions/project';
import { useSidebarProjectDelete } from './useSidebarProjectDelete';

// 公共汇总入口还导出会初始化 Electron IPC 的 UI 组件；此流程只装配真实菜单规则。
vi.mock('@/domains/workspace/ui/sidebar', () =>
  import('@/domains/workspace/ui/sidebar/functions/projectMenuModel')
);

afterEach(() => {
  registerUserAgentDirectoryPort(null);
});

function registerAgents(projectIds: readonly (readonly string[])[]): void {
  const directory: UserAgentDirectoryPort = {
    agents: computed(() => projectIds.map((ids, index) => ({
      agentId: `custom:agent-${index}`,
      name: `Agent ${index}`,
      description: '',
      icon: { kind: 'text', text: 'A' },
      color: { background: 'blue', tone: 'soft', glyph: null },
      projectIds: ids,
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
    }))),
    ready: computed(() => true),
    projects: computed(() => []),
    resolveDeletedAgentName: async () => null,
  };
  registerUserAgentDirectoryPort(directory);
}

describe('前端项目删除确认流程', () => {
  it('默认项目不可发起删除，普通项目取消无副作用，确认后才调用删除入口', async () => {
    const ordinary: Project = {
      id: 'ordinary', name: 'Research', description: null, icon: null,
      systemRole: null, canDelete: true, createdAt: 1, updatedAt: 1,
    };
    const defaultProject: Project = {
      ...ordinary, id: 'default', name: 'Default', systemRole: 'default', canDelete: false,
    };
    const deleteProject = vi.fn<(projectId: string) => Promise<void>>().mockResolvedValue(undefined);
    const deletion = useSidebarProjectDelete({
      getProjects: () => [ordinary, defaultProject],
      deleteProject,
      countNeeds: projectId => projectId === ordinary.id ? 2 : 0,
      workspaceMessage: (key, params) => params?.count ? `${key}:${params.count}` : key,
    });

    await deletion.handleDeleteProject(defaultProject.id);
    expect(deletion.showDeleteProjectDialog.value).toBe(false);
    expect(deleteProject).not.toHaveBeenCalled();

    await deletion.handleDeleteProject(ordinary.id);
    expect(deletion.showDeleteProjectDialog.value).toBe(true);
    expect(deletion.deleteDialogRisk.value).toBe('workspace.sidebar.project.delete.needs:2');
    expect(deleteProject).not.toHaveBeenCalled();
    deletion.handleCancelDeleteProject();
    expect(deletion.showDeleteProjectDialog.value).toBe(false);
    await deletion.handleConfirmDeleteProject();
    expect(deleteProject).not.toHaveBeenCalled();

    await deletion.handleDeleteProject(ordinary.id);
    await deletion.handleConfirmDeleteProject();
    expect(deleteProject).toHaveBeenCalledExactlyOnceWith(ordinary.id);
    expect(deletion.showDeleteProjectDialog.value).toBe(false);
  });

  it('只有仅属于待删项目的 Agent 才在说明后追加提醒，数量按当前名录计算', async () => {
    const ordinary: Project = {
      id: 'ordinary', name: 'Research', description: null, icon: null,
      systemRole: null, canDelete: true, createdAt: 1, updatedAt: 1,
    };
    const deletion = useSidebarProjectDelete({
      getProjects: () => [ordinary],
      deleteProject: vi.fn(async () => undefined),
      countNeeds: () => 0,
      workspaceMessage: (key, params) => {
        if (key === 'workspace.sidebar.project.delete.messageWithName') return `删除 ${params?.projectName}。`;
        if (key === 'workspace.sidebar.project.delete.agentsOnlyInProject') return `有 ${params?.count} 个只用于这里。`;
        return key;
      },
    });

    registerAgents([['other']]);
    await deletion.handleDeleteProject(ordinary.id);
    expect(deletion.deleteDialogMessage.value).toBe('删除 Research。');

    deletion.handleCancelDeleteProject();
    registerAgents([['ordinary'], ['ordinary', 'other'], []]);
    await deletion.handleDeleteProject(ordinary.id);
    expect(deletion.deleteDialogMessage.value).toBe('删除 Research。有 1 个只用于这里。');
  });
});
