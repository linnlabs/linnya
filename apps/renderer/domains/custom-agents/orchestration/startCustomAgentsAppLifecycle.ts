import { startCustomAgentsLifecycle } from './startCustomAgentsLifecycle';

/**
 * App 启动时调用一次：订阅推送并读一份全量列表，对话名录与管理页共用这份常驻快照。
 */
export function startCustomAgentsAppLifecycle(): () => void {
  return startCustomAgentsLifecycle();
}
