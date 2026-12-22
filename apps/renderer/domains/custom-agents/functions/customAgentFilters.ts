import type { CustomAgentListItem } from '@app/schemas/custom-agent-requests';

export const ALL_PROJECTS_FILTER = 'all' as const;

/**
 * 按项目筛选列表：
 * - 全部项目：保持服务端顺序；
 * - 指定项目：该项目的 Agent 排在前面，未限定项目的（所有项目）排在后面，仅属于其他项目的隐藏。
 */
export function filterCustomAgentsByProject(
  agents: readonly CustomAgentListItem[],
  projectFilter: string,
): readonly CustomAgentListItem[] {
  if (projectFilter === ALL_PROJECTS_FILTER) return agents;
  const inProject: CustomAgentListItem[] = [];
  const unrestricted: CustomAgentListItem[] = [];
  for (const agent of agents) {
    if (agent.project_ids.includes(projectFilter)) {
      inProject.push(agent);
    } else if (agent.project_ids.length === 0) {
      unrestricted.push(agent);
    }
  }
  return [...inProject, ...unrestricted];
}

/** 列表行右侧的项目摘要：无限定显示“所有项目”，多个按当前语言分隔符连接。 */
export function formatAgentProjectSummary(
  projectIds: readonly string[],
  resolveProjectName: (projectId: string) => string | null,
  options: { readonly allProjectsLabel: string; readonly separator: string },
): string {
  if (projectIds.length === 0) return options.allProjectsLabel;
  const names = projectIds
    .map(id => resolveProjectName(id))
    .filter((name): name is string => Boolean(name));
  if (names.length === 0) return options.allProjectsLabel;
  return names.join(options.separator);
}
