import type { EditorMessageResolver } from '../../../definitions/editorMessages';
import {
  BUILTIN_REVIEW_AGENT_IDS,
  BUILTIN_REVIEW_AGENT_NAME_KEYS,
  isBuiltinReviewAgentId,
  type ReviewAgent,
} from '../definitions/reviewAgent';

export function createBuiltinReviewAgents(): ReviewAgent[] {
  return BUILTIN_REVIEW_AGENT_IDS.map((id) => ({
    id,
    knowledge: '',
    isCustom: false,
  }));
}

export function readReviewAgentName(agent: ReviewAgent, editorMessage: EditorMessageResolver): string {
  if (agent.isCustom) return agent.name;
  return editorMessage(BUILTIN_REVIEW_AGENT_NAME_KEYS[agent.id]);
}

/** 解析已知审阅角色的显示名（系统角色走当前语言，自定义角色走当前名称）；认不出时返回 null。 */
export function resolveKnownReviewAgentName(
  agentId: string,
  availableAgents: readonly ReviewAgent[],
  editorMessage: EditorMessageResolver,
): string | null {
  const agent = availableAgents.find((candidate) => candidate.id === agentId);
  if (agent) return readReviewAgentName(agent, editorMessage);

  if (isBuiltinReviewAgentId(agentId)) {
    return editorMessage(BUILTIN_REVIEW_AGENT_NAME_KEYS[agentId]);
  }

  return null;
}

export function resolveReviewAgentName(
  agentId: string,
  availableAgents: readonly ReviewAgent[],
  editorMessage: EditorMessageResolver,
  fallbackName?: string,
): string {
  return resolveKnownReviewAgentName(agentId, availableAgents, editorMessage)
    ?? (fallbackName?.trim() || agentId);
}
