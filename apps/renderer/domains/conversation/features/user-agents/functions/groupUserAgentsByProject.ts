import type { UserAgentProjectSummary } from '../definitions/userAgentDirectory';

export interface UserAgentProjectGroup<T> {
  readonly project: UserAgentProjectSummary;
  readonly agents: readonly T[];
}

export interface GroupedUserAgents<T> {
  readonly thisProject: readonly T[];
  readonly allProjects: readonly T[];
  readonly otherProjects: readonly UserAgentProjectGroup<T>[];
}

/**
 * 按“本项目 / 所有项目 / 按项目分组的其他”给带项目归属的条目分组。
 * - 没有当前项目时，所有带项目的条目都算“其他”，按项目分别列出；
 * - 一个条目属于多个项目时，在每个对应项目下都出现；
 * - 项目顺序沿用 projects，空分组不保留。
 */
export function groupUserAgentsByProject<T extends { readonly projectIds?: readonly string[] }>(input: {
  readonly agents: readonly T[];
  readonly currentProjectId: string | null;
  readonly projects: readonly UserAgentProjectSummary[];
}): GroupedUserAgents<T> {
  const { agents, currentProjectId, projects } = input;
  const projectIdsOf = (agent: T): readonly string[] => agent.projectIds ?? [];
  const thisProject = currentProjectId === null
    ? []
    : agents.filter(agent => projectIdsOf(agent).includes(currentProjectId));
  const allProjects = agents.filter(agent => projectIdsOf(agent).length === 0);
  const otherAgents = currentProjectId === null
    ? agents.filter(agent => projectIdsOf(agent).length > 0)
    : agents.filter(
        agent => projectIdsOf(agent).length > 0 && !projectIdsOf(agent).includes(currentProjectId),
      );
  const otherProjects = projects
    .filter(project => currentProjectId === null || project.id !== currentProjectId)
    .map(project => ({
      project,
      agents: otherAgents.filter(agent => projectIdsOf(agent).includes(project.id)),
    }))
    .filter(group => group.agents.length > 0);
  return { thisProject, allProjects, otherProjects };
}
