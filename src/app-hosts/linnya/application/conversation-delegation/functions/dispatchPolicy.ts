import { DELEGATION_STOP, type ForegroundFact } from '../definitions/dispatch';

export function occupiesSlot(run: ForegroundFact | undefined, waitingApproval: boolean) {
  return (
    run &&
    (run.status === 'pending' ||
      (run.status === 'running' && !waitingApproval) ||
      (run.status === 'paused' && run.paused === null))
  );
}

/** HTTP 和外部 CLI 都能自由填写原因。专用标记只允许进程内派单操作写入。 */
export function resolveCancellationReason(reason: string | typeof DELEGATION_STOP) {
  if (typeof reason !== 'string') return reason.hostReason;
  return reason === DELEGATION_STOP.hostReason ? `user:${reason}` : reason;
}

/** 并发取消时两个调用都可能收到 cancelled。只认控制锁内实际写入的原因。 */
export function stoppedByLead(run: ForegroundFact) {
  return run.status === 'cancelled' && run.cancelReason === DELEGATION_STOP.hostReason;
}

export function mayStartDelivery(run: ForegroundFact | undefined, explicitInput: boolean) {
  return (
    !run ||
    run.status === 'completed' ||
    (explicitInput && (run.status === 'failed' || stoppedByLead(run)))
  );
}

/**
 * 命令被拒后不能替用户重试。用户在决策卡上作答，是看过被拒之后的新表态，常常就是在选另一种做法，
 * 所以 `answered` 时不再因为那次拒绝留住答复。用户停止、正在等用户和连续同因失败仍然拦。
 */
export function continuationBlock(
  runs: readonly ForegroundFact[],
  { waitingApproval, answered }: { waitingApproval: boolean; answered: boolean }
): string | null {
  const [last, previous] = runs;
  if (!last) return null;
  if (last.status === 'awaiting_user' || waitingApproval)
    return 'Waiting for the user. Do not retry or answer on their behalf.';
  if (last.status === 'cancelled' && !stoppedByLead(last))
    return 'The run was stopped. The user must resume work.';
  if (
    !answered &&
    (last.denied || /(?:permission|approval|access)[_.-]denied/iu.test(last.errorCode ?? ''))
  ) {
    return 'Permission was denied. User action is required.';
  }
  if (
    last.status === 'failed' &&
    previous?.status === 'failed' &&
    (last.errorCode
      ? last.errorCode === previous.errorCode
      : last.errorMessage === previous.errorMessage)
  ) {
    return `Repeated failure. User action is required. ${last.errorMessage ?? last.errorCode ?? ''}`;
  }
  return null;
}

/** 运行状态和待处理事项各自展示。子任务可以等审批，同时根仍在执行。 */
export function waitingFor(run: ForegroundFact, settling: boolean, approvalCount: number | null) {
  if (settling) return 'settlement';
  if (run.status === 'paused') return run.paused === null ? 'settlement' : 'user_continue';
  if (run.status === 'awaiting_user') return 'user_answer';
  if (run.status !== 'running') return null;
  if (approvalCount === null) return 'approval_unavailable';
  return approvalCount > 0 ? 'user_approval' : null;
}
