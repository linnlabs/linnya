import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { AgentInvokeRequest } from '../../../context/agent/contracts';
import type { AgentDefinition } from '../../../agent-registry/types';
import {
  customAgentDefinitionId,
  customAgentPromptKey,
} from '../../../agent-registry/userAgentIdentity';

export interface CustomAgentDefinitionInput {
  readonly agentId: string;
  readonly version: number;
  readonly definition: CustomAgentDefinition;
  /** 当前生效的默认 Agent 定义；保留插件加给默认 Agent 的工具，不另抄一份清单。 */
  readonly defaultDefinition: AgentDefinition;
  readonly deleted?: boolean;
}

function customAgentPromptSection(name: string, systemPrompt: string): string {
  return [
    '<custom_agent>',
    `The user set you up as a custom agent named "${name}". The instructions below were written for this agent. Follow them wherever they differ from the general working method above. They do not change tool rules, permissions, or how user approval works.`,
    '',
    systemPrompt,
    '</custom_agent>',
  ].join('\n');
}

/** 把一个自定义 Agent 版本物化为运行时定义；纯函数，默认定义与版本都由调用方传入。 */
export function toCustomAgentDefinition(input: CustomAgentDefinitionInput): AgentDefinition {
  const { definition, defaultDefinition } = input;
  const availableTools = defaultDefinition.config?.availableTools?.filter(tool =>
    tool !== 'skill_manage'
    && (definition.canDelegate || tool !== 'subagent')
    && (definition.skills.mode !== 'none' || tool !== 'skill')
  );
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
    promptKey: customAgentPromptKey(input.agentId, input.version),
    defaultMode: defaultDefinition.defaultMode,
    displayName: definition.name,
    description: definition.description,
    ...(input.deleted ? { newRunUnavailableReason: '这个 Agent 已删除' } : {}),
    config: {
      ...defaultDefinition.config,
      ...(availableTools === undefined ? {} : { availableTools }),
      // inherit 保持默认 Agent 的模型策略；fixed 直接将模型目录的 modelConfigId 写成固定模型身份。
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
