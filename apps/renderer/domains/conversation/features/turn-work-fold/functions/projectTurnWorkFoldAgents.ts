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

/**
 * 从这一轮的消息里提取帮忙的用户 Agent：先按消息顺序收集点名与子任务调用，再按编号/名字去重。
 * 不改写消息、不新增存储；折叠收起与运行中状态行共用这份展示数据。
 */
export function projectTurnWorkFoldAgents(
  messages: readonly BaseMessage[],
): TurnWorkFoldAgentsSummary {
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

  for (const message of messages) {
    if (message.type === 'user_input') {
      for (const agent of message.metadata?.mentioned_agents ?? []) {
        add(agent.agent_id, agent.name);
      }
      continue;
    }
    if (message.type !== 'tool_calls' || message.metadata.tool_name !== 'subagent') continue;
    const args = SubagentPresentationArgsSchema.safeParse(message.metadata.args);
    const result = message.metadata.status === 'success'
      ? SubagentResultSchema.safeParse({ data: message.metadata.data, observation: message.content })
      : null;
    if (result?.success && result.data.data.agent) {
      add(result.data.data.agent.id, result.data.data.agent.name);
      continue;
    }
    if (args.success && args.data.agent_name) add(null, args.data.agent_name);
  }

  return {
    visible: all.slice(0, MAX_VISIBLE_AGENTS),
    totalCount: all.length,
  };
}
