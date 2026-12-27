import { DELEGATION_STOP, type DelegationCommand, type ForegroundFact } from '../definitions/dispatch';

const USER_DECIDES =
  'Proceed only after the user says so in this conversation, or ask them to act in the delegated conversation.';

/** CLI 申报和 Host 复核必须按同一份命令分类，查询回执不需要写权限。 */
export function delegationAccess(kind: DelegationCommand['kind']) {
  return kind === 'list' || kind === 'show' ? 'required' : 'write';
}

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

/**
 * 模型报错或应用重启让运行停在断点上，不是用户按的暂停。断点照旧留给用户继续；
 * 明确的新输入也可以起新一轮取代它，等同用户在那段对话里直接发新消息。
 */
export function isInterrupted(run: ForegroundFact) {
  return run.status === 'paused' && run.paused !== null && run.reason !== 'user_pause';
}

/** 这一轮停下的时间。之后用户有没有再表态、续派是不是之后才登记，都和它比。 */
export function stoppedAt(run: ForegroundFact) {
  return run.paused ?? run.updated;
}

/**
 * 停止会丢掉断点，和另起一轮取代断点一样，主控不能替用户做这个决定。
 * 用户暂停之后又在主控对话里发过话（`userSpoke`），就由主控按他的话办。
 * 命令结果不明时，用户的话代替不了核对，照样拦。
 */
export function userPauseBlock(run: ForegroundFact, userSpoke: boolean): string | null {
  if (run.status !== 'paused') return null;
  if (run.reason === 'user_pause' && !userSpoke)
    return `The user paused this run. ${USER_DECIDES}`;
  if (run.reason === 'tool_reconciliation_required')
    return 'A command may already have taken effect (tool_reconciliation_required). The user must check the result before proceeding.';
  return null;
}

/** `resumed`：派单是在用户停下这一轮、又在主控对话里表态之后登记的。 */
export function mayStartDelivery(
  run: ForegroundFact | undefined,
  explicitInput: boolean,
  resumed: boolean
) {
  return (
    !run ||
    run.status === 'completed' ||
    (explicitInput && (run.status === 'failed' || stoppedByLead(run) || isInterrupted(run))) ||
    (resumed && (run.status === 'cancelled' || (run.status === 'paused' && run.paused !== null)))
  );
}

/**
 * 这一轮为什么没做成。中断的运行被新一轮取代或被主控停掉后变成 cancelled，
 * 停下时的原因仍留在原处；不认它，先停再派就能绕过补救上限。
 */
function failureCause(run: ForegroundFact): string | null {
  if (run.status === 'failed') return run.errorCode ?? run.errorMessage;
  if (isInterrupted(run)) return run.reason;
  const ended =
    run.status === 'cancelled' && (run.errorCode === 'RUN_REPLACED' || stoppedByLead(run));
  return ended && !run.unanswered && run.reason !== 'user_pause' ? run.reason : null;
}

/**
 * 命令被拒后不能替用户重试。用户在决策卡上作答，是看过被拒之后的新表态，常常就是在选另一种做法，
 * 所以 `userAnswered` 时不再因为那次拒绝留住答复。用户停止或暂停、正在等用户和连续同因失败仍然拦。
 * `userSpoke` 是用户在这一轮停下之后又在主控对话里发过话，主控照他的话续派，以上几种都放行；
 * 正在等用户回答或批准时仍要他本人处理，命令结果不明时仍要他先核对。
 */
export function continuationBlock(
  runs: readonly ForegroundFact[],
  {
    waitingApproval,
    userAnswered,
    userSpoke,
  }: { waitingApproval: boolean; userAnswered: boolean; userSpoke: boolean }
): string | null {
  const [last, previous] = runs;
  if (!last) return null;
  const pause = userPauseBlock(last, userSpoke);
  if (pause) return pause;
  if (last.status === 'awaiting_user' || waitingApproval)
    return 'Waiting for the user. Do not retry or answer on their behalf.';
  if (userSpoke) return null;
  if (last.status === 'cancelled' && !stoppedByLead(last))
    return `The user stopped this run. ${USER_DECIDES}`;
  if (
    !userAnswered &&
    (last.denied || /(?:permission|approval|access)[_.-]denied/iu.test(last.errorCode ?? ''))
  ) {
    return `Permission was denied. ${USER_DECIDES}`;
  }
  const cause = failureCause(last);
  // 用户在最近一轮里发过话，就是看过情况后的新要求，从这一轮重新计。
  if (cause !== null && !last.userInput && previous && failureCause(previous) === cause) {
    return `Repeated failure. ${USER_DECIDES} ${(last.status === 'failed' && last.errorMessage) || cause}`;
  }
  return null;
}

/** 运行状态和待处理事项各自展示。子任务可以等审批，同时根仍在执行。 */
export function waitingFor(
  run: ForegroundFact,
  {
    settling,
    approvalCount,
    blocked,
  }: { settling: boolean; approvalCount: number | null; blocked: boolean }
) {
  if (settling) return 'settlement';
  if (run.status === 'paused') {
    if (run.paused === null) return 'settlement';
    return blocked ? 'user_continue' : 'lead_continue';
  }
  if (run.status === 'awaiting_user') return 'user_answer';
  if (run.status !== 'running') return null;
  if (approvalCount === null) return 'approval_unavailable';
  return approvalCount > 0 ? 'user_approval' : null;
}
