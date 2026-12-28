import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { AgentInvokeRequest } from '../../../context/agent/contracts';
import type { AgentDefinition } from '../../../agent-registry/types';
import {
  customAgentDefinitionId,
  customAgentPromptKey,
} from '../../../agent-registry/userAgentIdentity';

export type CustomAgentDefinitionRole = 'conversation' | 'helper';

export interface CustomAgentDefinitionInput {
  readonly agentId: string;
  readonly version: number;
  readonly definition: CustomAgentDefinition;
  /** conversation 用当前默认 Agent 为底；helper 用通用子 Agent 为底，两边都保留底子已装配的工具。 */
  readonly defaultDefinition: AgentDefinition;
  readonly role: CustomAgentDefinitionRole;
  readonly deleted?: boolean;
}

function customAgentPromptSection(name: string, systemPrompt: string): string {
  return [
    '<custom_agent>',
    `The user created you as the agent named "${name}". What follows is what the user wrote for you. It defines your job, your tone and the form of every reply, so apply it to every message, and follow it over the general role, working method and answer format above. It does not change tool rules, permissions, or how user approval works.`,
    '',
    systemPrompt,
    '</custom_agent>',
  ].join('\n');
}

/** 把一个自定义 Agent 版本物化为运行时定义；纯函数，默认定义与版本都由调用方传入。 */
export function toCustomAgentDefinition(input: CustomAgentDefinitionInput): AgentDefinition {
  const { definition, defaultDefinition, role } = input;
  const inheritedTools = defaultDefinition.config?.availableTools?.filter(tool =>
    tool !== 'skill_manage'
    // 帮忙用途永不能再找人；对话用途一律保留 subagent，关了派活时只能找用户点名的，见下面的 subagentOnlyWhenMentioned。
    && (role === 'conversation' || tool !== 'subagent')
    && (definition.skills.mode !== 'none' || tool !== 'skill')
  );
  // 用户常建“画插图”一类的 Agent 再找它帮忙；通用子 Agent 不画图，所以在这里单独补上。
  const availableTools = role === 'helper' && inheritedTools
    ? [...inheritedTools, 'generate_image']
    : inheritedTools;
  const skill = definition.skills.mode === 'none'
    ? { enabled: false }
    : definition.skills.mode === 'all'
      ? { enabled: true }
      : { enabled: true, allowedSkills: [...definition.skills.names] };
  const defaultPromptBuilder = defaultDefinition.task?.systemPromptBuilder;
  const systemPromptBuilder = (request: AgentInvokeRequest): string => {
    const basePrompt = defaultPromptBuilder ? defaultPromptBuilder(request) : '';
    const section = customAgentPromptSection(definition.name, definition.systemPrompt);
    return basePrompt.length > 0 ? `${basePrompt}\n\n${section}` : section;
  };

  return {
    id: customAgentDefinitionId(input.agentId),
    promptKey: customAgentPromptKey(input.agentId, input.version, role),
    defaultMode: defaultDefinition.defaultMode,
    displayName: definition.name,
    description: definition.description,
    ...(input.deleted ? { newRunUnavailableReason: '这个 Agent 已删除' } : {}),
    config: {
      ...defaultDefinition.config,
      ...(availableTools === undefined ? {} : { availableTools }),
      ...(role === 'conversation' && !definition.canDelegate
        ? { subagentOnlyWhenMentioned: true }
        : {}),
      // inherit 沿用各自底子的模型策略（helper 底子是 inherit_parent）；fixed 写成固定模型身份。
      ...(definition.model.kind === 'fixed'
        ? { modelPolicy: { kind: 'fixed' as const, modelId: definition.model.modelConfigId } }
        : {}),
      // inherit 不写上限，跟随对话；只把明确选出的较低档位写入定义。
      ...(definition.permissionCap === 'inherit'
        ? {}
        : { commandPermissionCap: definition.permissionCap }),
      skill,
    },
    task: {
      ...defaultDefinition.task,
      systemPromptBuilder,
    },
  };
}
