import { listProjectAgents } from '@plugin/backend/projectReadRuntime';

/**
 * Agent 的显示名只从项目目录这一处取：格子、改动记录、任务回执和项目管理页说的是同一个名字。
 * 名称和说明都空着时，目录会拿 ID 顶替显示名；那不是名字，按没有名字处理，怎么称呼由调用方决定。
 * 名单到第一次要用时才查，只跟着一次读取走；长期留着会在改名之后一直给旧名字。
 */
export function createAgentNames(projectId: string) {
  let names: ReadonlyMap<string, string> | undefined;
  return (agentId: string | null): string | null => {
    if (!agentId) return null;
    names ??= new Map(listProjectAgents(projectId).map(agent => [agent.id, agent.displayName]));
    const name = names.get(agentId);
    return name && name !== agentId ? name : null;
  };
}
export type AgentNames = ReturnType<typeof createAgentNames>;
