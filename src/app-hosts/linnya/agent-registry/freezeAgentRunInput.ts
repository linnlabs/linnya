import type { AgentInvokeRequest } from '../context/agent/contracts';
import { findRegisteredAgentDefinitionByPromptKey } from './agentDefinitionResolver';
import { getAgentTask } from './agentTaskResolver';
import type { AgentDefinition } from './types';
import { getUserAgentDefinitionSource } from './userAgentDefinitionSource';

function shouldFreezeCallableAgents(definition: AgentDefinition): boolean {
  return definition.config?.availableTools?.includes('subagent') === true
    && definition.config?.allowedSubagentTypes === undefined;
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
  const callableAgents = shouldFreezeCallableAgents(definition)
    ? getUserAgentDefinitionSource()?.listCallableAgents({
        projectId: request.project_metadata?.id,
        excludeAgentId: definition.id,
      }) ?? []
    : undefined;
  return {
    ...request,
    callerAgentId: definition.id,
    allowedSubagentTypes: definition.config?.allowedSubagentTypes === undefined
      ? request.allowedSubagentTypes
      : definition.config.allowedSubagentTypes.filter(type => request.allowedSubagentTypes === undefined || request.allowedSubagentTypes.includes(type)),
    // 帮忙候选由本次 Agent 的定义决定，子运行不继承父级名单。
    callableAgents,
    // 技能名单只认这个 Agent 自己的定义：调用方不能放宽，子运行也不沿用父级的。
    allowedSkills: definition.config?.skill?.allowedSkills,
    frozenSystemPrompt: systemMessages[0].content,
  };
}
