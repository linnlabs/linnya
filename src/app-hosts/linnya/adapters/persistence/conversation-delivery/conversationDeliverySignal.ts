import { createDatabaseSignal } from 'src/infra/sqlite/databaseSignal';

const signal = createDatabaseSignal();

/** 送达登记的失效信号：等待、写进对话、失败、撤销之间的任何变化。 */
export const notifyConversationDeliveriesChanged = signal.notify;
export const subscribeConversationDeliveries = signal.subscribe;
