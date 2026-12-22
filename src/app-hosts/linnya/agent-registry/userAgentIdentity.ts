/**
 * 用户自定义 Agent 的对内/对外身份。
 *
 * `AgentDefinition.id` 用 `custom:<agentId>`，在历史、运行记录和会话选择里保持同一身份；
 * `AgentDefinition.promptKey` 用 `custom:<agentId>@<version>`：运行描述冻结的 promptKey 因此
 * 固定在开始时的那一版。恢复兼容检查按这个键取到同一版定义，用户中途修改设置不会让停着的
 * 运行无法继续；任务解析缓存按 key 区分，新旧版本也不会串用。新的一轮仍从会话选中的
 * `AgentDefinition.id` 解析到当前版本。
 */

const CUSTOM_AGENT_PREFIX = 'custom:';

export interface CustomAgentPromptKey {
  readonly agentId: string;
  readonly version: number;
}

export function customAgentDefinitionId(agentId: string): string {
  return `${CUSTOM_AGENT_PREFIX}${agentId}`;
}

export function customAgentPromptKey(agentId: string, version: number): string {
  return `${customAgentDefinitionId(agentId)}@${version}`;
}

export function isCustomAgentDefinitionId(id: string): boolean {
  return id.startsWith(CUSTOM_AGENT_PREFIX);
}

export function parseCustomAgentDefinitionId(id: string): string | undefined {
  if (!isCustomAgentDefinitionId(id)) return undefined;
  const agentId = id.slice(CUSTOM_AGENT_PREFIX.length);
  return agentId.length > 0 ? agentId : undefined;
}

export function isCustomAgentPromptKey(promptKey: string): boolean {
  return promptKey.startsWith(CUSTOM_AGENT_PREFIX);
}

export function parseCustomAgentPromptKey(
  promptKey: string,
): CustomAgentPromptKey | undefined {
  if (!isCustomAgentPromptKey(promptKey)) return undefined;
  const separator = promptKey.lastIndexOf('@');
  if (separator <= CUSTOM_AGENT_PREFIX.length) return undefined;
  const versionText = promptKey.slice(separator + 1);
  if (!/^[1-9]\d*$/u.test(versionText)) return undefined;
  const version = Number(versionText);
  if (!Number.isSafeInteger(version)) return undefined;
  return {
    agentId: promptKey.slice(CUSTOM_AGENT_PREFIX.length, separator),
    version,
  };
}
