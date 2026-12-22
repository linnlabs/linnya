import type { AgentDefinition } from './types';

/**
 * 用户自定义 Agent 定义的只读来源端口。
 *
 * agent-registry 不直接读数据库；组合根登记实现，未登记时按“没有用户 Agent”处理。
 * 按 id 只能取未删除的当前版本；按 promptKey 要能取到已删除 Agent 的历史版本，供停着的运行恢复。
 */
export interface UserAgentDefinitionSource {
  findCurrentById(id: string): AgentDefinition | undefined;
  findByPromptKey(promptKey: string): AgentDefinition | undefined;
  listCurrent(): readonly AgentDefinition[];
}

let registeredSource: UserAgentDefinitionSource | null = null;

export function registerUserAgentDefinitionSource(source: UserAgentDefinitionSource): void {
  registeredSource = source;
}

export function getUserAgentDefinitionSource(): UserAgentDefinitionSource | null {
  return registeredSource;
}

export function clearUserAgentDefinitionSourceForTest(): void {
  registeredSource = null;
}
