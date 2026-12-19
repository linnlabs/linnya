import { isInterruptionSeen } from '../functions/resolveConversationRunStatus';
import { useConversationActivitySeenStore } from '../store/conversationActivitySeenStore';

/** 这次中断是否已经看过；与侧栏记号共用同一份记录，打开对话后两处一起消失。 */
export function useInterruptionSeen() {
  const seen = useConversationActivitySeenStore();
  return (run: { readonly conversationId: string; readonly runId: string; readonly endedAt: number }): boolean =>
    isInterruptionSeen(run.conversationId, { run_id: run.runId, updated_at: run.endedAt }, seen);
}
