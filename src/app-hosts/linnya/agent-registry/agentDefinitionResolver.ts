import { PromptKeys } from './prompt.types';
import type { AgentDefinition } from './types';
import {
  getAllRegisteredAgentDefinitionsForStaticCatalog,
  getRegisteredAgentDefinitions,
} from 'src/app-hosts/linnya/plugin-registry/builtin';
import {
  isCustomAgentDefinitionId,
  isCustomAgentPromptKey,
} from './userAgentIdentity';
import { getUserAgentDefinitionSource } from './userAgentDefinitionSource';

export function listRegisteredAgentDefinitions(): AgentDefinition[] {
  const source = getUserAgentDefinitionSource();
  return [...getRegisteredAgentDefinitions(), ...(source?.listCurrent() ?? [])];
}

export function findRegisteredAgentDefinitionByPromptKey(
  promptKey: string
): AgentDefinition | undefined {
  if (isCustomAgentPromptKey(promptKey)) {
    return getUserAgentDefinitionSource()?.findByPromptKey(promptKey);
  }
  return getRegisteredAgentDefinitions().find(definition => definition.promptKey === promptKey);
}

export function findRegisteredAgentDefinitionById(agentId: string): AgentDefinition | undefined {
  if (isCustomAgentDefinitionId(agentId)) {
    return getUserAgentDefinitionSource()?.findCurrentById(agentId);
  }
  return getRegisteredAgentDefinitions().find(definition => definition.id === agentId);
}

export function listRegisteredAgentPromptKeys(): string[] {
  return listRegisteredAgentDefinitions().map(definition => definition.promptKey);
}

// 老库的 runs 仍可能记录这些内部身份。名单只用于读历史，不随新增的一次性用途扩展。
const retiredInternalAgentIds = [
  PromptKeys.AUTOCOMPLETE,
  PromptKeys.WRITING,
  PromptKeys.TRANSLATION,
  PromptKeys.AUDIO_SUMMARY,
  PromptKeys.CONVERSATION_TITLE,
  // 旧版编辑器批注运行只为读取历史记录保留身份。
  'annotation',
];

/** 统计对话参与者时，同时排除已退役和已停用插件留下的内部运行。 */
export function listInternalAgentIds(): ReadonlySet<string> {
  const ids = new Set<string>(retiredInternalAgentIds);
  for (const definition of getAllRegisteredAgentDefinitionsForStaticCatalog()) {
    if (definition.internal) ids.add(definition.id);
  }
  return ids;
}
