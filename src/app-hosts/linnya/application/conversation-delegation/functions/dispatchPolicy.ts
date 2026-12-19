import type { ForegroundFact } from '../definitions/dispatch';

export function occupiesSlot(run: ForegroundFact | undefined, waitingApproval: boolean) {
  return (
    run &&
    (run.status === 'pending' ||
      (run.status === 'running' && !waitingApproval) ||
      (run.status === 'paused' && run.paused === null))
  );
}

export function mayStartDelivery(run: ForegroundFact | undefined, dispatch: boolean) {
  return !run || run.status === 'completed' || (dispatch && run.status === 'failed');
}

export function continuationBlock(
  runs: readonly ForegroundFact[],
  waitingApproval: boolean
): string | null {
  const [last, previous] = runs;
  if (!last) return null;
  if (last.status === 'awaiting_user' || waitingApproval)
    return 'Waiting for the user. Do not retry or answer on their behalf.';
  if (last.status === 'cancelled') return 'The run was stopped. The user must resume work.';
  if (last.denied || /(?:permission|approval|access)[_.-]denied/iu.test(last.errorCode ?? '')) {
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
