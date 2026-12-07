import { AsyncLocalStorage } from 'node:async_hooks';
import { withActionActor, type ActionActor } from 'src/domains/action-ledger';

// Shell 插件命令只在进入记录或字段写事务时继承这里的身份，其他文档 owner 仍沿用各自的入口。
const caller = new AsyncLocalStorage<ActionActor>();
export function withPluginRecordActor<T>(actor: ActionActor | undefined, operation: () => T): T {
  return actor ? caller.run(actor, operation) : operation();
}
export function runPluginRecordWrite<T>(operation: () => T): T {
  const actor = caller.getStore();
  return actor ? withActionActor(actor, operation) : operation();
}
