import type { CommandApprovalPendingProjectionV1 } from '@app/schemas/commands';
import type { WorkbenchActivityQuery } from '@app/schemas/workbench';
import { settledRunActivity } from '../../conversation-activity';
import { selectCommandApprovalRunScope, type ConversationControlRunRecord } from '../../conversation-control';
import type { ActivitySegment, WorkbenchExecutionMetric, WorkbenchExecutionTail } from '../definitions/workbenchPorts';

const MAX_CONVERSATIONS = 200;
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

/** 先按最后活动时间选取，再在对话内按起点排列。对话数满后，已入选对话的旧段仍有机会保留。 */
export function selectActivitySegments(
  query: WorkbenchActivityQuery, now: number, metrics: readonly WorkbenchExecutionMetric[],
  tails: readonly WorkbenchExecutionTail[], approvals: ReadonlyMap<string, number | null>,
) {
  const candidates: ActivitySegment[] = [];
  function include(segment: ActivitySegment | null) {
    if (!segment) return;
    const end = segment.endedAt ?? now;
    // 段含结束那一毫秒（也可能是零时长），查询窗口不含 to。开放段不向未来延伸。
    if (segment.startedAt < query.to && end >= query.from && segment.startedAt <= end) candidates.push(segment);
  }
  for (const metric of metrics) include(measured(metric));
  for (const tail of tails) include(unmeasured(tail, approvals.get(tail.runId)));
  candidates.sort((a, b) => (b.endedAt ?? now) - (a.endedAt ?? now) || b.startedAt - a.startedAt
    || a.identity.runId.localeCompare(b.identity.runId));

  const conversations = new Set<string>();
  const runIds = new Set<string>();
  const segments: ActivitySegment[] = [];
  for (const segment of candidates) {
    if (segments.length === MAX_SEGMENTS) break;
    const { conversationId, runId } = segment.identity;
    if (conversations.size === MAX_CONVERSATIONS && !conversations.has(conversationId)) continue;
    conversations.add(conversationId);
    runIds.add(runId);
    segments.push(segment);
  }
  return { segments, runIds: [...runIds], truncated: segments.length < candidates.length };
}
