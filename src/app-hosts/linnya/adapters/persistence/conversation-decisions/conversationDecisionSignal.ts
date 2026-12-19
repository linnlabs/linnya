import { createDatabaseSignal } from 'src/infra/sqlite/databaseSignal';

const signal = createDatabaseSignal();

/** 决策卡的失效信号。卡片上的送达状态另由送达登记的信号通知，组合根把两者合在一起。 */
export const notifyConversationDecisionsChanged = signal.notify;
export const subscribeConversationDecisions = signal.subscribe;
