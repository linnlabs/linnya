import type { DelegationCommand } from './definitions/dispatch';
export type { ConversationDelegationReader } from './definitions/conversationDelegation';
export { DELEGATION_STOP } from './definitions/dispatch';
export { delegationAccess, resolveCancellationReason } from './functions/dispatchPolicy';
export type { DelegationCommand } from './definitions/dispatch';
export { DelegationCapacityError, executeDelegation } from './orchestration/executeDelegation';
export { reconcileDelegatedRuns } from './orchestration/reconcileDelegatedRuns';

export interface DelegationCommandPort {
  execute(
    input: { conversationId: string; projectId: string; runId: string; signal: AbortSignal },
    command: DelegationCommand
  ): Promise<unknown>;
}
