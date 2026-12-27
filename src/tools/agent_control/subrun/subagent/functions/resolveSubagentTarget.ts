import type { SubagentArgs } from '@app/schemas';
import { findRegisteredAgentDefinitionByPromptKey } from 'src/app-hosts/linnya/agent-registry/agentDefinitionResolver';
import { customAgentDefinitionId } from 'src/app-hosts/linnya/agent-registry/userAgentIdentity';
import type { SubagentTypeContribution } from 'src/app-hosts/linnya/plugin-registry/types';
import { modelCatalog } from 'src/domains/model-catalog';
import type { ToolContext } from '../../../../types';
import { resolveSubagentType } from './resolveSubagentType';

/** 用户创建的 Agent 在结果和运行记录里的统一类型名；具体是谁看 `agent`。 */
export const CUSTOM_AGENT_SUBAGENT_TYPE = 'custom_agent';

/** 一次 subagent 调用最终要启动的角色。 */
export interface SubagentTarget {
  readonly type: string;
  readonly promptKey: string;
  readonly modelId: string;
  readonly inheritTurns: number;
  readonly allowedSubagentTypes?: readonly string[];
  readonly inheritEnvironment?: boolean;
  readonly agent?: { readonly id: string; readonly name: string };
}

function requireParentModelId(context: ToolContext): string {
  const modelId = context.modelId?.trim();
  if (!modelId) throw new Error('subagent: context.modelId is required');
  return modelId;
}

function resolveCustomAgent(name: string, context: ToolContext): SubagentTarget {
  // 只认运行开始时冻结的名单：名字、版本都是那时的，用户中途改名或删除不影响这次运行。
  const callable = context.callableAgents ?? [];
  const match = callable.find(agent => agent.name === name);
  if (!match) {
    const names = callable.map(agent => agent.name).join(', ') || '(none)';
    throw new Error(`subagent: unknown agent_name "${name}"; available agents: ${names}`);
  }
  const definition = findRegisteredAgentDefinitionByPromptKey(match.promptKey);
  if (!definition) throw new Error(`subagent: agent "${name}" is unavailable`);
  const policy = definition.config?.modelPolicy;
  const fixedModelId = policy?.kind === 'fixed' ? policy.modelId : undefined;
  if (fixedModelId !== undefined && modelCatalog.getModel(fixedModelId) === undefined) {
    throw new Error(
      `Agent "${name}" 的固定模型 "${fixedModelId}" 不可用（已删除或已停用）；请修改这个 Agent 的模型设置。`
    );
  }
  return {
    type: CUSTOM_AGENT_SUBAGENT_TYPE,
    promptKey: match.promptKey,
    modelId: fixedModelId ?? requireParentModelId(context),
    inheritTurns: 0,
    agent: { id: customAgentDefinitionId(match.agentId), name: match.name },
  };
}

/** `agent_name` 找用户创建的 Agent，否则按 `subagent_type` 找登记的类型；两者互斥由参数 schema 保证。 */
export function resolveSubagentTarget(
  args: Pick<SubagentArgs, 'agent_name' | 'subagent_type'>,
  registeredTypes: readonly SubagentTypeContribution[],
  context: ToolContext,
): SubagentTarget {
  if (args.agent_name !== undefined) return resolveCustomAgent(args.agent_name, context);
  const contribution = resolveSubagentType(args.subagent_type, registeredTypes);
  return {
    type: contribution.type,
    promptKey: contribution.promptKey,
    modelId: requireParentModelId(context),
    // 默认隔离；确有角色语义需要时，由 subagent_type 注册方显式声明父历史策略。
    inheritTurns: contribution.inheritTurns ?? 0,
    allowedSubagentTypes: contribution.allowedSubagentTypes,
    inheritEnvironment: contribution.inheritEnvironment,
  };
}
