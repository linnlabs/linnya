import { createDatabaseSignal } from 'src/infra/sqlite/databaseSignal';

const signal = createDatabaseSignal<string>();

/**
 * runs 表的写入者在同一数据库连接上报告“这个对话的运行事实可能变了”。
 * 不带状态内容，读取方收到后重读 conversation activity；监听约束见 `createDatabaseSignal`。
 * 写入者固定在 run-registry、event-store 与 history-mutation 三处，由
 * `__tests__/runWriteOwnership.test.ts` 约束新的 runs 写入必须同时发出通知。
 */
export const notifyRunActivityChanged = signal.notify;
export const subscribeRunActivity = signal.subscribe;
