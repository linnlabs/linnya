import type Database from 'better-sqlite3';
import type { CustomAgents } from 'src/domains/custom-agents';
import type { CustomAgent, CustomAgentDefinition } from '@app/schemas/custom-agents';
import { PromptKeys } from '../../../agent-registry/prompt.types';
import { findRegisteredAgentDefinitionByPromptKey } from '../../../agent-registry/agentDefinitionResolver';
import type { AgentDefinition } from '../../../agent-registry/types';
import { deriveUnattendedAgent } from '../../../agent-registry/agents/scheduled';
import type { UserAgentDefinitionSource } from '../../../agent-registry/userAgentDefinitionSource';
import type { CallableAgent } from '../../../context/agent/contracts';
import {
  customAgentDefinitionId,
  customAgentPromptKey,
  parseCustomAgentDefinitionId,
  parseCustomAgentPromptKey,
} from '../../../agent-registry/userAgentIdentity';
import {
  toCustomAgentDefinition,
  type CustomAgentDefinitionRole,
} from '../functions/toCustomAgentDefinition';
import { createRuntimeCustomAgents } from './createRuntimeCustomAgents';

function defaultAgentDefinition(): AgentDefinition {
  const definition = findRegisteredAgentDefinitionByPromptKey(PromptKeys.DEFAULT);
  if (!definition) throw new Error('[CustomAgents] 默认 Agent 定义不可用');
  return definition;
}

function helperBaseDefinition(): AgentDefinition {
  const definition = findRegisteredAgentDefinitionByPromptKey(PromptKeys.SUBAGENT_GENERAL);
  if (!definition) throw new Error('[CustomAgents] 通用子 Agent 定义不可用');
  return definition;
}

function toCallableAgent(agent: Pick<CustomAgent, 'id' | 'version' | 'definition'>): CallableAgent {
  return {
    agentId: agent.id,
    name: agent.definition.name,
    description: agent.definition.description,
    promptKey: customAgentPromptKey(agent.id, agent.version, 'helper'),
  };
}

/** 组合根登记的用户 Agent 定义来源；数据库按首次查询惰性打开，不在装配阶段读取业务表。 */
export function createUserAgentDefinitionSource(
  db: Database.Database,
): UserAgentDefinitionSource {
  let customAgents: CustomAgents | null = null;
  const service = (): CustomAgents => {
    customAgents ??= createRuntimeCustomAgents(db);
    return customAgents;
  };

  const convert = (
    agentId: string,
    version: number,
    definition: CustomAgentDefinition,
    deleted: boolean,
    role: CustomAgentDefinitionRole | 'scheduled' = 'conversation',
  ): AgentDefinition => {
    if (role === 'scheduled') {
      // 定时运行先按对话用途转换，保留用户提示词与权限上限，再套唯一的无人值守改造。
      const conversation = toCustomAgentDefinition({
        agentId,
        version,
        definition,
        defaultDefinition: defaultAgentDefinition(),
        role: 'conversation',
        deleted,
      });
      return deriveUnattendedAgent(
        conversation,
        customAgentDefinitionId(agentId),
        customAgentPromptKey(agentId, version, 'scheduled'),
      );
    }
    return toCustomAgentDefinition({
      agentId,
      version,
      definition,
      defaultDefinition: role === 'helper' ? helperBaseDefinition() : defaultAgentDefinition(),
      role,
      deleted,
    });
  };

  return {
    findCurrentById(id) {
      const agentId = parseCustomAgentDefinitionId(id);
      if (agentId === undefined) return undefined;
      const current = service().read(agentId);
      if (current.status !== 'ok') return undefined;
      return convert(agentId, current.agent.version, current.agent.definition, false);
    },

    findByPromptKey(promptKey) {
      const parsed = parseCustomAgentPromptKey(promptKey);
      if (parsed === undefined) return undefined;
      const version = service().readVersion(parsed.agentId, parsed.version);
      if (version.status !== 'ok') return undefined;
      // 已删除 Agent 的版本仍可恢复停着的运行；新运行由 newRunUnavailableReason 拦下。
      const current = service().read(parsed.agentId);
      return convert(
        parsed.agentId,
        parsed.version,
        version.version.definition,
        current.status === 'deleted',
        parsed.role,
      );
    },

    listCurrent() {
      return service().list({ scope: 'all' }).map(agent =>
        convert(agent.id, agent.version, agent.definition, false)
      );
    },

    listCallableAgents(input) {
      const agents = input.projectId === undefined
        ? service().list({ scope: 'unrestricted' })
        : [
            ...service().list({ scope: 'this_project', projectId: input.projectId }),
            ...service().list({ scope: 'unrestricted' }),
          ];
      return agents
        .filter(agent => agent.definition.invocable && customAgentDefinitionId(agent.id) !== input.excludeAgentId)
        .map(toCallableAgent)
        .sort((left, right) =>
          left.name.localeCompare(right.name, 'zh-CN') || left.agentId.localeCompare(right.agentId));
    },

    resolveMentionedAgents(input) {
      return input.agentIds.flatMap((definitionId) => {
        const agentId = parseCustomAgentDefinitionId(definitionId);
        if (agentId === undefined || definitionId === input.excludeAgentId) return [];
        const current = service().read(agentId);
        return current.status === 'ok' ? [toCallableAgent(current.agent)] : [];
      });
    },
  };
}
