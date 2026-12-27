import type { CommandApprovalPendingProjectionV1 } from '@app/schemas/commands';
import type { WorkbenchActivityQuery } from '@app/schemas/workbench';
import { settledRunActivity } from '../../conversation-activity';
import { selectCommandApprovalRunScope, type ConversationControlRunRecord } from '../../conversation-control';
import type { ActivitySegment, WorkbenchExecutionMetric, WorkbenchExecutionTail } from '../definitions/workbenchPorts';

const MAX_SEGMENTS = 2000;

export function needsApprovalCheck(tail: WorkbenchExecutionTail): boolean {
  return tail.status !== 'awaiting_user' && settledRunActivity(tail) === null;
}

/** 和侧栏一样看整棵运行树，已有回复、仍在处理的命令不算等待。 */
export function firstApprovalAt(
  tail: WorkbenchExecutionTail, scope: readonly ConversationControlRunRecord[],
  pending: readonly CommandApprovalPendingProjectionV1[],
): number | null {
  const ids = selectCommandApprovalRunScope(tail.conversationId, tail.runId, scope);
  let first: number | null = null;
  for (const approval of pending) {
    if (approval.status !== 'awaiting_reply' || !ids.has(approval.agent_run_id)) continue;
    if (first === null || approval.requested_at_ms < first) first = approval.requested_at_ms;
  }
  return first;
}

function measured(metric: WorkbenchExecutionMetric): ActivitySegment | null {
  const { durationMs, endedAt } = metric;
  // 与 EventStore 的用时投影一致。缺时长的结算仍是分界，不能改用整轮起点补出一段。
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0 || durationMs > endedAt) return null;
  const outcome = metric.outcome === 'awaiting_user' ? 'waiting'
    : settledRunActivity({ status: metric.outcome }) === 'interrupted' ? 'interrupted' : 'completed';
  return { identity: metric, startedAt: endedAt - durationMs, endedAt, outcome };
}

function unmeasured(tail: WorkbenchExecutionTail, approvalAt: number | null | undefined): ActivitySegment | null {
  const startedAt = tail.resumedAt ?? tail.startedAt;
  const settled = settledRunActivity(tail);
  if (settled) {
    // 强退时没有执行结算，启动恢复只改控制态。最后一条事件之后，连机器是否开着都不知道。
    if (tail.lastEventAt === null) return null;
    return { identity: tail, startedAt, endedAt: tail.lastEventAt, outcome: settled === 'idle' ? 'completed' : 'interrupted' };
  }
  // 没读到审批事实时不能宣称仍在工作。确认没有待批命令才有开放的段。
  if (tail.status === 'awaiting_user' || approvalAt === undefined) return null;
  return { identity: tail, startedAt, endedAt: approvalAt, outcome: approvalAt === null ? 'running' : 'waiting' };
}

/** 非法用时仍是结算分界，但不能成为向前翻页的落点。 */
export function previousMetricAt(metrics: Iterable<WorkbenchExecutionMetric>): number | null {
  for (const metric of metrics) if (measured(metric)) return metric.endedAt;
  return null;
}

export function activitySegments(
  query: WorkbenchActivityQuery, now: number, metrics: readonly WorkbenchExecutionMetric[],
  tails: readonly WorkbenchExecutionTail[], approvals: ReadonlyMap<string, number | null>, previousAt: number | null,
) {
  const segments: ActivitySegment[] = [];
  function include(segment: ActivitySegment | null) {
    if (!segment) return;
    const end = segment.endedAt ?? now;
    if (segment.startedAt >= query.to || segment.startedAt > end) return;
    // 跨午夜的工作也属于前一天。即使本页已展示整段，往前翻也不能跳过午夜前的部分。
    if (end >= query.from) segments.push(segment);
    if (segment.startedAt < query.from) {
      const at = Math.min(end, query.from - 1);
      if (previousAt === null || at > previousAt) previousAt = at;
    }
  }
  for (const metric of metrics) include(measured(metric));
  for (const tail of tails) include(unmeasured(tail, approvals.get(tail.runId)));
  segments.sort((a, b) => (b.endedAt ?? now) - (a.endedAt ?? now) || b.startedAt - a.startedAt
    || a.identity.runId.localeCompare(b.identity.runId));
  return { segments, previousAt };
}

/** 只有逐段清单限制返回量，汇总始终按完整窗口计算。 */
export function selectActivitySegments(candidates: readonly ActivitySegment[]) {
  return { segments: candidates.slice(0, MAX_SEGMENTS), truncated: candidates.length > MAX_SEGMENTS };
}
