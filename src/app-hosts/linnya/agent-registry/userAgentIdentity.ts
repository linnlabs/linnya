/**
 * 用户自定义 Agent 的对内/对外身份。
 *
 * `AgentDefinition.id` 用 `custom:<agentId>`，在历史、运行记录和会话选择里保持同一身份；
 * `AgentDefinition.promptKey` 用 `custom:<agentId>@<version>`：运行描述冻结的 promptKey 因此
 * 固定在开始时的那一版。恢复兼容检查按这个键取到同一版定义，用户中途修改设置不会让停着的
 * 运行无法继续；任务解析缓存按 key 区分，新旧版本也不会串用。新的一轮仍从会话选中的
 * `AgentDefinition.id` 解析到当前版本。
 *
 * 被当前 Agent 找去帮忙时仍用同一个 `AgentDefinition.id`，路由键追加 `/helper`；
 * 定时运行使用无人值守用途，路由键追加 `/scheduled`。用途按版本分开核对恢复和任务缓存，
 * 不另加缓存机制。
 */

const CUSTOM_AGENT_PREFIX = 'custom:';
const HELPER_SUFFIX = '/helper';
const SCHEDULED_SUFFIX = '/scheduled';

export type CustomAgentPromptKeyRole = 'conversation' | 'helper' | 'scheduled';

export interface CustomAgentPromptKey {
  readonly agentId: string;
  readonly version: number;
  readonly role: CustomAgentPromptKeyRole;
}

export function customAgentDefinitionId(agentId: string): string {
  return `${CUSTOM_AGENT_PREFIX}${agentId}`;
}

export function customAgentPromptKey(
  agentId: string,
  version: number,
  role: CustomAgentPromptKeyRole = 'conversation',
): string {
  const base = `${customAgentDefinitionId(agentId)}@${version}`;
  if (role === 'helper') return `${base}${HELPER_SUFFIX}`;
  return role === 'scheduled' ? `${base}${SCHEDULED_SUFFIX}` : base;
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
  const role: CustomAgentPromptKeyRole = promptKey.endsWith(HELPER_SUFFIX)
    ? 'helper'
    : promptKey.endsWith(SCHEDULED_SUFFIX) ? 'scheduled' : 'conversation';
  const suffix = role === 'helper' ? HELPER_SUFFIX : role === 'scheduled' ? SCHEDULED_SUFFIX : '';
  const base = suffix === '' ? promptKey : promptKey.slice(0, -suffix.length);
  const separator = base.lastIndexOf('@');
  if (separator <= CUSTOM_AGENT_PREFIX.length) return undefined;
  const versionText = base.slice(separator + 1);
  if (!/^[1-9]\d*$/u.test(versionText)) return undefined;
  const version = Number(versionText);
  if (!Number.isSafeInteger(version)) return undefined;
  return {
    agentId: base.slice(CUSTOM_AGENT_PREFIX.length, separator),
    version,
    role,
  };
}
