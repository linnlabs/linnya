import type { CommandApprovalPendingProjectionV1 } from '@app/schemas/commands';
import type { WorkbenchActivity, WorkbenchActivityQuery, WorkbenchActivityTotals, WorkbenchActivityTotalsQuery, WorkbenchSource } from '@app/schemas/workbench';
import type { RunOutputEntry } from 'src/domains/action-ledger';
import type { ActivitySegment, ActivityWindow, WorkbenchExecutionTail, WorkbenchPorts } from '../definitions/workbenchPorts';
import { activityConversations } from '../functions/activityConversations';
import { activityTotals } from '../functions/activityTotals';
import { activitySegments, previousMetricAt, firstApprovalAt, needsApprovalCheck, selectActivitySegments } from '../functions/activitySegments';

/** Commands 按对话提供内存快照。只有存在审批时才需要批量展开运行树，确认是不是当前根的后代。 */
async function readApprovalTimes(
  ports: WorkbenchPorts, tails: readonly WorkbenchExecutionTail[], unavailable: Set<WorkbenchSource>,
) {
  const times = new Map<string, number | null>();
  const checks: { tail: WorkbenchExecutionTail; pending: readonly CommandApprovalPendingProjectionV1[] }[] = [];
  for (const tail of tails.filter(needsApprovalCheck)) {
    try {
      const pending = ports.activity.approvals.readControlPending(tail.conversationId);
      if (pending === undefined) throw new Error('Command approvals are not available');
      if (pending.length) checks.push({ tail, pending });
      else times.set(tail.runId, null);
    } catch (error: unknown) {
      unavailable.add('approvals');
      ports.reportFailure('approvals', error);
    }
  }
  if (checks.length) {
    const records = await ports.activity.runs.readCandidates(checks.map(({ tail }) => tail.conversationId));
    for (const { tail, pending } of checks) {
      times.set(tail.runId, firstApprovalAt(tail, records.get(tail.conversationId) ?? [], pending));
    }
  }
  return times;
}

async function readExecutions(ports: WorkbenchPorts, query: ActivityWindow) {
  const now = ports.now();
  const unavailable = new Set<WorkbenchSource>();
  const metrics = ports.runs.readActivityMetrics(query);
  const previous = previousMetricAt(ports.runs.previousMetrics(query));
  // 结算与窗口之间还可能有强退或等待审批的尾段，早于该结算就不可能更近。
  const tails = ports.runs.readActivityTails({ ...query, from: previous ?? 0 });
  const approvals = await readApprovalTimes(ports, tails, unavailable);
  const { segments, previousAt } = activitySegments(query, now, metrics, tails, approvals, previous);
  return { now, unavailable, segments, previousAt };
}

/** 运行和事件是工作记录的主体，读取失败交给 HTTP 报错。账本失败只影响各段的产出。 */
function readOutputs(
  ports: WorkbenchPorts, segments: readonly ActivitySegment[], unavailable: Set<WorkbenchSource>, window?: WorkbenchActivityQuery,
): readonly RunOutputEntry[] {
  if (!segments.length) return [];
  try {
    const ids = new Set<string>();
    for (const { identity } of segments) ids.add(window ? identity.projectId : identity.runId);
    return window ? ports.readWindowOutputs([...ids], window) : ports.readRunOutputs([...ids]);
  } catch (error: unknown) {
    unavailable.add('progress');
    ports.reportFailure('progress', error);
    return [];
  }
}

export async function readWorkbenchActivity(ports: WorkbenchPorts, query: WorkbenchActivityQuery): Promise<WorkbenchActivity> {
  const { segments, now, unavailable, previousAt } = await readExecutions(ports, query);
  const selected = selectActivitySegments(segments);
  const entries = readOutputs(ports, selected.segments, unavailable);
  return {
    ...query, generated_at: now, previous_at: previousAt, truncated: selected.truncated, unavailable: [...unavailable],
    conversations: activityConversations(selected.segments, entries, now),
  };
}

export async function readWorkbenchActivityTotals(
  ports: WorkbenchPorts, query: WorkbenchActivityTotalsQuery,
): Promise<WorkbenchActivityTotals> {
  const { segments, now, unavailable, previousAt } = await readExecutions(ports, query);
  const entries = readOutputs(ports, segments, unavailable, query);
  return {
    from: query.from, to: query.to, generated_at: now, previous_at: previousAt, unavailable: [...unavailable],
    ...activityTotals(query, segments, entries, now),
  };
}
