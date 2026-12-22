import type { AgentInvokeRequest, CallableAgent } from '../context/agent/contracts';
import { findRegisteredAgentDefinitionByPromptKey } from './agentDefinitionResolver';
import { getAgentTask } from './agentTaskResolver';
import { withoutTargetlessSubagent } from './agentDelegationScope';
import type { AgentDefinition } from './types';
import { getUserAgentDefinitionSource } from './userAgentDefinitionSource';

/**
 * 这次运行能按名字找的用户 Agent。工具表里没有 `subagent` 时不写名单。
 * 用户点名的总是加入；其余的只给没有限定委派范围的 Agent。
 */
function resolveCallableAgents(
  definition: AgentDefinition,
  request: AgentInvokeRequest
): readonly CallableAgent[] | undefined {
  const availableTools = request.availableTools ?? definition.config?.availableTools;
  if (!availableTools?.includes('subagent')) return undefined;
  const source = getUserAgentDefinitionSource();
  const mentioned = source?.resolveMentionedAgents({
    agentIds: (request.mentionedAgents ?? []).map(agent => agent.agent_id),
    excludeAgentId: definition.id,
  }) ?? [];
  const limited = definition.config?.subagentOnlyWhenMentioned === true
    || definition.config?.allowedSubagentTypes !== undefined;
  if (limited) return mentioned.length > 0 ? mentioned : undefined;
  const listed = source?.listCallableAgents({
    projectId: request.project_metadata?.id,
    excludeAgentId: definition.id,
  }) ?? [];
  const listedIds = new Set(listed.map(agent => agent.agentId));
  return [...listed, ...mentioned.filter(agent => !listedIds.has(agent.agentId))];
}

/** 关了“可以派活”时没有内置类型可选，其余按定义限定。 */
function limitSubagentTypes(definition: AgentDefinition, request: AgentInvokeRequest): readonly string[] | undefined {
  if (definition.config?.subagentOnlyWhenMentioned === true) return [];
  const allowed = definition.config?.allowedSubagentTypes;
  if (allowed === undefined) return request.allowedSubagentTypes;
  return allowed.filter(type =>
    request.allowedSubagentTypes === undefined || request.allowedSubagentTypes.includes(type));
}

/** 物化 task 的真实系统消息；不散落调用 prompt builder，也不在恢复时重新查询动态输入。 */
export function freezeAgentRunInput(request: AgentInvokeRequest): AgentInvokeRequest {
  const definition = findRegisteredAgentDefinitionByPromptKey(request.promptKey);
  if (!definition) throw new Error(`Agent definition unavailable: ${request.promptKey}`);
  const task = getAgentTask(request.promptKey);
  if (!('supportsFrozenSystemPrompt' in task) || task.supportsFrozenSystemPrompt !== true) {
    throw new Error(`Agent task does not support frozen run inputs: ${definition.id}`);
  }
  const systemMessages = task
    .buildMessages(request, [])
    .filter(message => message.role === 'system' && message.type === 'system_prompt');
  if (systemMessages.length !== 1 || typeof systemMessages[0]?.content !== 'string') {
    throw new Error(`Agent task must expose one textual system prompt: ${definition.id}`);
  }
  // 工具说明在一次运行里保持不变；名单在首次接纳时连同带版本的 helper 路由键一起冻结，
  // 父运行停下后用户改名、改设置或删除 Agent，恢复调用仍按开始时那一版核对，不重新查最新名单。
  const callableAgents = resolveCallableAgents(definition, request);
  return {
    ...request,
    availableTools: withoutTargetlessSubagent(definition, request.availableTools, callableAgents !== undefined),
    callerAgentId: definition.id,
    allowedSubagentTypes: limitSubagentTypes(definition, request),
    // 帮忙候选由本次 Agent 的定义决定，子运行不继承父级名单。
    callableAgents,
    // 技能名单只认这个 Agent 自己的定义：调用方不能放宽，子运行也不沿用父级的。
    allowedSkills: definition.config?.skill?.allowedSkills,
    frozenSystemPrompt: systemMessages[0].content,
  };
}
