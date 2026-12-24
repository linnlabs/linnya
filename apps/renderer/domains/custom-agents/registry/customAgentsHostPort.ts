/**
 * “我的 Agent”页需要、但归其他 domain 的能力，由 app 层组装后注册。
 * 本 domain 不直接读定时任务 store，也不编排新对话。
 */
export interface CustomAgentsHostPort {
  /** 正在使用该 Agent 的未结束定时任务数，删除确认框用。 */
  countScheduledTasks(agentId: string): number;
  /** 打开一段由该 Agent 接手的新对话。 */
  openTryChat(agentId: string): Promise<void>;
}

let registeredPort: CustomAgentsHostPort | null = null;

export function registerCustomAgentsHostPort(port: CustomAgentsHostPort): void {
  registeredPort = port;
}

export function getCustomAgentsHostPort(): CustomAgentsHostPort {
  if (!registeredPort) throw new Error('[customAgentsHostPort] port has not been registered');
  return registeredPort;
}
