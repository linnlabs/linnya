import type { DelegationStore } from '../../../adapters/persistence/conversation-delegation';
import type { ConversationDeliveryStore } from '../../../adapters/persistence/conversation-delivery';
import { delegationWake, wakeChanges } from '../functions/wake';

/** 运行事实先于失效信号。启动后按未收口的登记重读，不需要另存游标或重放 Shell。 */
export function reconcileDelegatedRuns(
  store: DelegationStore,
  deliveries: ConversationDeliveryStore
) {
  for (const run of store.unsettled()) {
    const { runId, conversationId, lead } = run;
    store.write(() => {
      const fact = store.runs.exact(conversationId, runId);
      if (!fact || store.runs.isSettling(fact) || !store.target(conversationId)) return;
      const approvals = fact.status === 'running' ? store.runs.waiting(conversationId, fact) : [];
      const { terminal, changes } = wakeChanges(
        fact,
        approvals,
        store.runs.leadBlock(conversationId, fact)
      );
      if (run.origin === 'delegation')
        store.clearObsoleteWaits(
          runId,
          changes.flatMap(change => (change.key ? [change.key] : []))
        );
      if (lead && store.target(lead)) {
        for (const change of changes) {
          const notice = delegationWake(run, lead, change);
          if (deliveries.read([notice.id]).has(notice.id)) continue;
          deliveries.enqueueInTransaction(notice);
          store.recordWake(run, notice.id, change.key);
        }
      }
      if (terminal && run.origin === 'delegation') store.settled(runId);
    });
  }
}
