import type { AgentDefinition } from './types';

/**
 * 关了“可以派活”的用户 Agent 只能找用户点名的 Agent；这一次没有可找的人时，工具表里就没有 `subagent`。
 *
 * 用在两处：请求构建按“消息里有没有点名”收窄，上下文用量估算读的是这份工具表；
 * 运行开始冻结名单时再按实际找到的人收窄，点名的 Agent 可能已经删除。
 */
export function withoutTargetlessSubagent(
  definition: AgentDefinition | undefined,
  availableTools: readonly string[] | undefined,
  hasTarget: boolean,
): string[] | undefined {
  if (availableTools === undefined) return undefined;
  if (definition?.config?.subagentOnlyWhenMentioned !== true || hasTarget) return [...availableTools];
  return availableTools.filter(tool => tool !== 'subagent');
}
