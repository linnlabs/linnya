import { preserveInteractiveRunError } from './preserveInteractiveRunError';
import type { SSEEvent } from '@linnlabs/linnkit/contracts';
import type { InteractiveRunSnapshot, PendingRunInteraction } from '../definitions/interactiveRun';

export function readPendingRunInteraction(
  event: Extract<SSEEvent, { type: 'requires_user_interaction' }>
): PendingRunInteraction {
  return {
    interactionId: event.interaction_id,
    runId: event.run_id,
    toolCallId: event.tool_call_id,
    checkpointRevision: event.checkpoint_revision,
    resumeToken: event.resume_token,
  };
}

export function reduceInteractiveRunEvent(
  current: InteractiveRunSnapshot | undefined,
  event: SSEEvent
): InteractiveRunSnapshot | undefined {
  const next = projectInteractiveRunEvent(current, event);
  return next && next !== current ? preserveInteractiveRunError(current, next) : next;
}

function projectInteractiveRunEvent(
  current: InteractiveRunSnapshot | undefined,
  event: SSEEvent
): InteractiveRunSnapshot | undefined {
  if (event.lane === 'auxiliary' || event.visibility === 'none') return current;
  // 重试通知只展示事实，不能把已暂停/结算的运行重新变成 running；只有还在等新 transport
  // 第一条事实时，它才能证明本次执行已经开跑（首轮请求就被限流时，之前不会有任何其他事件）。
  if (event.type === 'llm_retry' && !provesExecutionStarted(current, event)) return current;
  if (
    current?.executionId &&
    event.execution_id &&
    current.executionId !== event.execution_id &&
    current.status !== 'starting' &&
    current.status !== 'submitting' &&
    current.status !== 'continuing'
  ) {
    return current;
  }
  /**
   * 用户可以在旧 transport 的 transport_end 到达前提交问卷。beginSubmitting 已把控制权
   * 交给新的 resume transport，此后旧 execution 的迟到事件不得让状态倒退，也不得释放
   * 新 transport 的 controller。每次 resume 都由 host 分配新的 executionId。
   */
  if (
    (current?.status === 'submitting' || current?.status === 'continuing') &&
    current.executionId &&
    event.execution_id === current.executionId
  ) {
    return current;
  }
  // 同一 conversation 只允许一个 foreground run；活跃期内其它 run 的迟到事件没有控制权。
  if (
    isInteractiveRunBusy(current) &&
    current?.runId &&
    event.run_id &&
    event.run_id !== current.runId
  ) {
    return current;
  }
  const runId = event.run_id ?? current?.runId;
  const identity = {
    conversationId: event.conversation_id,
    runId,
    turnId: event.turn_id,
    executionId: event.execution_id ?? current?.executionId,
    // 开始时间属于这次运行：同一运行的后续事件沿用，换了运行就丢掉。
    startedAt: runId !== undefined && runId === current?.runId ? current.startedAt : undefined,
  };

  // 暂停/停止请求发出后，队列中的进度事件不能撤销控制意图；由正式结算或请求失败恢复。
  const isSettlingControl = current?.status === 'pausing' || current?.status === 'cancelling';

  if (event.type === 'requires_user_interaction') {
    return {
      ...identity,
      status: isSettlingControl ? current.status : 'awaiting_user',
      pendingInteraction: readPendingRunInteraction(event),
    };
  }
  if (event.type === 'error') {
    return {
      ...identity,
      // error 是失败事实，不是 run 终态；生命周期只由 run_status/Host 结算决定。
      // 用户文案由消息投影器归一化后写入，不能临时展示 Provider 原始错误。
      status: current?.status === 'continuing' || current?.status === 'submitting'
        ? 'running'
        : current?.status ?? 'running',
    };
  }
  if (event.type === 'run_status') {
    if (event.status === 'awaiting_user') {
      return current?.pendingInteraction
        ? { ...current, ...identity, status: isSettlingControl ? current.status : 'awaiting_user' }
        : current;
    }
    if (isSettlingControl && (event.status === 'pending' || event.status === 'running')) {
      return current;
    }
    if (event.status === 'pending' || event.status === 'running' || event.status === 'paused') {
      return {
        ...identity,
        status: event.status === 'pending' ? 'starting' : event.status,
        pendingInteraction: current?.pendingInteraction,
      };
    }
    return {
      ...identity,
      status:
        event.status === 'cancelled'
          ? 'cancelled'
          : event.status === 'failed'
            ? 'failed'
            : 'completed',
      pendingInteraction: undefined,
      error: event.status === 'failed' ? (current?.error ?? event.reason_message) : current?.error,
    };
  }
  if (isSettlingControl || event.type === 'run_execution_metrics' || event.type === 'transport_end') return current;
  return {
    ...identity,
    status: 'running',
    pendingInteraction: current?.pendingInteraction,
  };
}

function provesExecutionStarted(
  current: InteractiveRunSnapshot | undefined,
  event: Extract<SSEEvent, { type: 'llm_retry' }>
): boolean {
  if (event.status !== 'waiting' && event.status !== 'retrying') return false;
  return (
    current?.status === 'starting' ||
    current?.status === 'submitting' ||
    current?.status === 'continuing'
  );
}

export function isInteractiveRunBusy(snapshot: InteractiveRunSnapshot | undefined): boolean {
  return (
    snapshot?.status === 'starting' ||
    snapshot?.status === 'running' ||
    snapshot?.status === 'pausing' ||
    snapshot?.status === 'continuing' ||
    snapshot?.status === 'reconnecting' ||
    snapshot?.status === 'awaiting_user' ||
    snapshot?.status === 'submitting' ||
    snapshot?.status === 'cancelling'
  );
}

/**
 * 运行还没结束：忙碌中，或已暂停等用户继续。时间线的状态行、终态折叠和任务进度都按这一口径，
 * 因为暂停后的运行还会接着做，它的过程仍是用户正在看的内容。
 */
export function isInteractiveRunUnfinished(snapshot: InteractiveRunSnapshot | undefined): boolean {
  return isInteractiveRunBusy(snapshot) || snapshot?.status === 'paused';
}

export function assertInteractiveRunCanStart(
  conversationId: string,
  snapshot: InteractiveRunSnapshot | undefined
): void {
  if (!isInteractiveRunBusy(snapshot)) return;
  throw new Error(
    `Conversation ${conversationId} already has active foreground run ${snapshot?.runId ?? 'pending-registration'}`
  );
}
