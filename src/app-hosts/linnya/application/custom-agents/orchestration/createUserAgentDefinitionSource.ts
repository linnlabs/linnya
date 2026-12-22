import type Database from 'better-sqlite3';
import { createSqliteCustomAgents, type CustomAgents } from 'src/domains/custom-agents';
import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import { PromptKeys } from '../../../agent-registry/prompt.types';
import { findRegisteredAgentDefinitionByPromptKey } from '../../../agent-registry/agentDefinitionResolver';
import type { AgentDefinition } from '../../../agent-registry/types';
import type { UserAgentDefinitionSource } from '../../../agent-registry/userAgentDefinitionSource';
import {
  parseCustomAgentDefinitionId,
  parseCustomAgentPromptKey,
} from '../../../agent-registry/userAgentIdentity';
import { getRegisteredAgentDefinitions } from '../../../plugin-registry/builtin';
import { toCustomAgentDefinition } from '../functions/toCustomAgentDefinition';

function reservedAgentNames(): readonly string[] {
  return getRegisteredAgentDefinitions().map(definition =>
    definition.displayName?.trim() || definition.description.trim() || definition.id
  );
}

function defaultAgentDefinition(): AgentDefinition {
  const definition = findRegisteredAgentDefinitionByPromptKey(PromptKeys.DEFAULT);
  if (!definition) throw new Error('[CustomAgents] 默认 Agent 定义不可用');
  return definition;
}

/** 组合根登记的用户 Agent 定义来源；数据库按首次查询惰性打开，不在装配阶段读取业务表。 */
export function createUserAgentDefinitionSource(
  db: Database.Database,
): UserAgentDefinitionSource {
  let customAgents: CustomAgents | null = null;
  const service = (): CustomAgents => {
    customAgents ??= createSqliteCustomAgents(db, {
      reservedNames: reservedAgentNames,
      now: () => Date.now(),
    });
    return customAgents;
  };

  const convert = (
    agentId: string,
    version: number,
    definition: CustomAgentDefinition,
    deleted: boolean,
  ): AgentDefinition => toCustomAgentDefinition({
    agentId,
    version,
    definition,
    defaultDefinition: defaultAgentDefinition(),
    deleted,
  });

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
      );
    },

    listCurrent() {
      return service().list({ scope: 'all' }).map(agent =>
        convert(agent.id, agent.version, agent.definition, false)
      );
    },
  };
}
