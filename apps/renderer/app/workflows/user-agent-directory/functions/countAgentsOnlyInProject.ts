import type { UserAgentEntry } from '@/domains/conversation/features/user-agents';

/** 只归属这个项目、同时属于别的项目不算的用户 Agent 数量。 */
export function countAgentsOnlyInProject(
  agents: readonly Pick<UserAgentEntry, 'projectIds'>[],
  projectId: string,
): number {
  return agents.filter(agent => agent.projectIds.length === 1 && agent.projectIds[0] === projectId).length;
}
