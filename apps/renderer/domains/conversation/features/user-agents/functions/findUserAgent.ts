import { defaultCustomAgentIcon } from '@app/schemas/custom-agents';
import type { UserAgentEntry, UserAgentLookup } from '../definitions/userAgentDirectory';

/**
 * 按运行时编号或名字找一位用户 Agent。子任务还在跑、失败或只有名字时按名字找。
 * 已删除的 Agent 不在名录里：仍给出名字 + 默认头像 + gray，避免每处展示各自造一份兜底。
 */
export function findUserAgent(
  agents: readonly UserAgentEntry[],
  lookup: UserAgentLookup,
): UserAgentEntry {
  const found = lookup.agentId
    ? agents.find(agent => agent.agentId === lookup.agentId)
    : lookup.name
      ? agents.find(agent => agent.name === lookup.name)
      : undefined;
  if (found) return found;
  const name = lookup.name ?? lookup.agentId ?? '';
  return {
    agentId: lookup.agentId ?? '',
    name,
    description: '',
    icon: defaultCustomAgentIcon(name),
    color: { background: 'gray', tone: 'soft', glyph: null },
    projectIds: [],
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
  };
}
