import {
  SubagentPresentationArgsSchema,
  SubagentResultSchema,
} from '@app/schemas';
import type { BaseMessage } from '../../../types';
import type { ConversationTurnWorkFoldAgent } from '../../../ui/messageCanvas';

export interface TurnWorkFoldAgentsSummary {
  readonly visible: readonly ConversationTurnWorkFoldAgent[];
  readonly totalCount: number;
}

const MAX_VISIBLE_AGENTS = 3;

function summarize(agents: readonly ConversationTurnWorkFoldAgent[]): TurnWorkFoldAgentsSummary {
  const all: ConversationTurnWorkFoldAgent[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();

  function add(agentId: string | null, name: string | null | undefined): void {
    const trimmedName = name?.trim();
    if (!trimmedName) return;
    if ((agentId !== null && seenIds.has(agentId)) || seenNames.has(trimmedName)) return;
    if (agentId !== null) seenIds.add(agentId);
    seenNames.add(trimmedName);
    all.push({ agentId, name: trimmedName });
  }

  for (const agent of agents) add(agent.agentId, agent.name);
  return {
    visible: all.slice(0, MAX_VISIBLE_AGENTS),
    totalCount: all.length,
  };
}

/**
 * 从这一轮的消息里提取真正派出去帮忙的用户 Agent：运行中的子任务用参数里的名字，
 * 成功的用结果里的 Agent 身份；用户只是 @ 了、没派出去或没派成的都不算。
 * 不改写消息、不新增存储；折叠收起与运行中状态行共用这份展示数据。
 */
export function projectTurnWorkFoldAgents(
  messages: readonly BaseMessage[],
): TurnWorkFoldAgentsSummary {
  const all: ConversationTurnWorkFoldAgent[] = [];
  for (const message of messages) {
    if (message.type !== 'tool_calls' || message.metadata.tool_name !== 'subagent') continue;
    if (message.metadata.status === 'success') {
      const result = SubagentResultSchema.safeParse({
        data: message.metadata.data,
        observation: message.content,
      });
      if (result.success && result.data.data.agent) {
        all.push({
          agentId: result.data.data.agent.id,
          name: result.data.data.agent.name,
        });
      }
      continue;
    }
    if (message.metadata.status !== 'loading') continue;
    const args = SubagentPresentationArgsSchema.safeParse(message.metadata.args);
    if (args.success && args.data.agent_name) {
      all.push({ agentId: null, name: args.data.agent_name });
    }
  }
  return summarize(all);
}

/** 后端随窗口带回的 Agent 列表也走同一套去重与最多 3 个的展示规则。 */
export function summarizeTurnWorkFoldAgents(
  agents: readonly ConversationTurnWorkFoldAgent[],
): TurnWorkFoldAgentsSummary {
  return summarize(agents);
}
