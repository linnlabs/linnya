import { AsyncLocalStorage } from 'node:async_hooks';
import type { RunId } from '@linnlabs/linnkit/contracts';
import type { RecordClaimRevocationTarget, RecordClaimRevocationTargets } from '@app/schemas';
import { createRecordClaimInteraction, type RevocationRequest } from '@linnya/plugin-host-contract/backend/record-claims/interaction';
import { currentActionActor } from 'src/domains/action-ledger';
import { inPluginRecordExecution } from './pluginRecordActor';

const interaction = createRecordClaimInteraction(new AsyncLocalStorage<RevocationRequest>());

export type CancelClaimRevocationRun = (runId: RunId, conversationId: string) => Promise<void>;

export async function dispatchRecordClaimRevocation<T>(event: object, targets: RecordClaimRevocationTargets,
  signal: AbortSignal, dispatch: () => Promise<T>, cancelCommittedRuns?: (noticeIds: readonly string[]) => Promise<void>) {
  const stopNoticeIds: string[] = [];
  try {
    return await interaction.dispatch(event, targets, signal, dispatch, id => stopNoticeIds.push(id));
  } finally {
    // 插件可能还有外层事务。只有 handler 结束后仍查得到的通知才能触发取消。
    if (stopNoticeIds.length) await cancelCommittedRuns?.(stopNoticeIds);
  }
}

export function consumeRecordClaimRevocation(event: unknown, target: RecordClaimRevocationTarget) {
  if (!inPluginRecordExecution() && currentActionActor()?.kind === 'user') return interaction.consume(event, target);
}
