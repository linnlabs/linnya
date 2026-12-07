import { AsyncLocalStorage } from 'node:async_hooks';
import { withActionActor, type ActionActor } from 'src/domains/action-ledger';

// 端口可由插件缓存；身份与命令声明的写权限随每次执行进入，不能在打开端口时捕获。
type Caller = ActionActor | undefined | (() => ActionActor | undefined);
const caller = new AsyncLocalStorage<{ actor: Caller; writable: boolean }>();
/** 命令和工具可以嵌套在其他调用中，不能继承外层界面事件的收回权。 */
export function inPluginRecordExecution(): boolean { return caller.getStore() !== undefined; }
export function withPluginRecordActor<T>(actor: Caller, operation: () => T, writable = true): T {
  return caller.run({actor,writable}, operation);
}
export function runPluginRecordRead<T>(operation: () => T): T {
  const bound = caller.getStore()?.actor;
  const actor = typeof bound === 'function' ? bound() : bound;
  return actor ? withActionActor(actor, operation) : operation();
}
export function runPluginRecordWrite<T>(operation: () => T): T {
  if (caller.getStore()?.writable === false) throw new Error('插件命令未获准写入内部数据');
  return runPluginRecordRead(operation);
}
