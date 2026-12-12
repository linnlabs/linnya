import type { SSETransportEndEvent } from '@linnlabs/linnkit/contracts';
import { isInteractiveRunUnfinished, type InteractiveRunSnapshot } from '../features/interactive-run';
import type { MessageProjectionState } from '../services/messageProjection';

// 当前对话也占一个名额，留出另一个名额给刚结束的相邻对话。
const SETTLED_PROJECTION_LIMIT = 2;

/**
 * 首问回执证明本轮写入了历史。Host finalize 等待持久化完成后才依次交付
 * run_status 和 transport_end，必须核对同一执行，不能把断流或旧连接收尾当成结算。
 */
export function isPersistedProjectionEnd(
  event: SSETransportEndEvent,
  run: InteractiveRunSnapshot | undefined,
  projection: MessageProjectionState,
): boolean {
  return !!event.run_id
    && run?.runId === event.run_id
    && run.executionId === event.execution_id
    && run.turnId === event.turn_id
    && (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled')
    && projection.committedTurnId === event.turn_id
    && projection.runStates.size === 0;
}

/**
 * 历史重开可能已清掉终态控制快照，结算凭据仍在。新 reader 和等待恢复的运行不占名额。
 * 若在历史 FIFO 回放中收到终态，当前对话已经占一个名额，但不能销毁仍在回放的队列。
 */
export function selectSettledProjectionsToRelease(
  oldestFirst: readonly {
    readonly id: string;
    readonly run: InteractiveRunSnapshot | undefined;
    readonly hasTransport: boolean;
    readonly buffering: boolean;
  }[],
  activeId: string | null,
): string[] {
  const settled = oldestFirst.filter(item =>
    !item.hasTransport && !isInteractiveRunUnfinished(item.run)
  );
  return settled
    .filter(item => item.id !== activeId && !item.buffering)
    .slice(0, Math.max(0, settled.length - SETTLED_PROJECTION_LIMIT))
    .map(item => item.id);
}
