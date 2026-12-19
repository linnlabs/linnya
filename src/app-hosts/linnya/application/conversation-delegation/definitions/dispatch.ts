import type { PermissionCeiling } from '../../conversation-delivery/definitions/flowDeliveryStart';
import type { ConversationControlRunRecord } from '../../conversation-control';

export interface DelegationActor extends PermissionCeiling {
  readonly conversationId: string;
  readonly projectId: string;
  readonly runId: string;
}
export type DispatchCommand = { requestId: string; prompt: string } & (
  | { kind: 'start'; title: string; agentId: string }
  | { kind: 'continue'; id: string }
);
export type DelegationCommand =
  | DispatchCommand
  | { kind: 'list' }
  | { kind: 'show' | 'stop'; id: string; requestId?: string }
  | { kind: 'show'; id: string; runId: string };

export const DELEGATION_STOP = { hostReason: 'delegation_stop' } as const;

export interface ForegroundFact {
  id: string;
  status: ConversationControlRunRecord['status'];
  updated: number;
  paused: number | null;
  reason: string | null;
  cancelReason: string | null;
  interaction: string | null;
  /** 停下时仍在等用户回答。此时 reason 是给用户看的问题，不是中断原因。 */
  unanswered: number;
  errorCode: string | null;
  errorMessage: string | null;
  denied: number;
  /** 用户在这一轮里发过话。 */
  userInput: number;
}
export interface DelegationWakeTarget {
  origin: 'delegation' | 'user';
  runId: string;
  conversationId: string;
  lead: string | null;
  title: string;
  id: string;
  requestId: string | null;
}
