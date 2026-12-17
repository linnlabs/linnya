import { shallowRef } from 'vue';
import { defineStore } from 'pinia';
import type { WorkspaceReturnPoint } from '../definitions/workspaceReturn';

/**
 * 进入整页前的工作区，只在整页打开期间有意义；回到工作区后留下的旧值由下次进入整页覆盖。
 * 单独存放而不并入 layoutStore：返回点带导航范围，layoutStore 不保存 scope。
 */
export const useWorkspaceReturnStore = defineStore('workspace-return', () => {
  const point = shallowRef<WorkspaceReturnPoint | null>(null);

  function remember(next: WorkspaceReturnPoint): void {
    point.value = next;
  }

  /** 项目被删除后不能再回到它的工作区。 */
  function forgetProject(projectId: string): void {
    const scope = point.value?.scope;
    if (scope?.kind === 'project' && scope.projectId === projectId) point.value = null;
  }

  return { point, remember, forgetProject };
});
