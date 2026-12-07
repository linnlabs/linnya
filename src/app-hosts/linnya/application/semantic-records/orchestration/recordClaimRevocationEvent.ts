import { AsyncLocalStorage } from 'node:async_hooks';
import type { RecordClaimRevocationTarget } from '@app/schemas';
import { createRecordClaimInteraction, type RevocationRequest } from '@linnya/plugin-host-contract/backend/record-claims/interaction';
import { currentActionActor } from 'src/domains/action-ledger';
import { inPluginRecordExecution } from './pluginRecordActor';

const interaction = createRecordClaimInteraction(new AsyncLocalStorage<RevocationRequest>());
export const dispatchRecordClaimRevocation = interaction.dispatch;

export function consumeRecordClaimRevocation(event: unknown, target: RecordClaimRevocationTarget): boolean {
  return !inPluginRecordExecution() && currentActionActor()?.kind === 'user' && interaction.consume(event, target);
}
