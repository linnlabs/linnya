import { createConnectionSignal } from '../../../../../infra/sqlite/connectionSignal';

const runActivity = createConnectionSignal<[conversationId: string]>();
const runSteps = createConnectionSignal<[conversationId: string]>();

/**
 * runs 表的写入者报告运行状态可能变了，读取方重读 conversation activity。
 * 写入者固定在 run-registry、event-store 与 history-mutation 三处，由
 * `__tests__/runWriteOwnership.test.ts` 约束新的 runs 写入必须同时发出通知。
 */
export const notifyRunActivityChanged = runActivity.notify;
export const subscribeRunActivity = runActivity.subscribe;

/**
 * 运行中的执行位置落了盘：正在执行的工具可能换了。唯一写入者是 execution-commit。
 * 一次运行会发很多次，与运行状态分开两路，订阅方自己限频。
 */
export const notifyRunStepChanged = runSteps.notify;
export const subscribeRunSteps = runSteps.subscribe;
