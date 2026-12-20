import type { CommandApprovalPendingProjectionV1 } from '@app/schemas/commands';
import type { WorkbenchActivity, WorkbenchActivityQuery, WorkbenchSource } from '@app/schemas/workbench';
import type { RunOutputEntry } from 'src/domains/action-ledger';
import type { WorkbenchExecutionTail, WorkbenchPorts } from '../definitions/workbenchPorts';
import { activityConversations } from '../functions/activityConversations';
import { firstApprovalAt, needsApprovalCheck, selectActivitySegments } from '../functions/activitySegments';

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

/** 运行和事件是工作记录的主体，读取失败交给 HTTP 报错。账本失败只影响各段的产出。 */
export async function readWorkbenchActivity(ports: WorkbenchPorts, query: WorkbenchActivityQuery): Promise<WorkbenchActivity> {
  const now = ports.now();
  const unavailable = new Set<WorkbenchSource>();
  const metrics = ports.runs.readActivityMetrics(query);
  const tails = ports.runs.readActivityTails(query);
  const approvals = await readApprovalTimes(ports, tails, unavailable);
  const selected = selectActivitySegments(query, now, metrics, tails, approvals);
  let entries: readonly RunOutputEntry[] = [];
  if (selected.runIds.length) {
    try {
      entries = ports.readRunOutputs(selected.runIds);
    } catch (error: unknown) {
      unavailable.add('progress');
      ports.reportFailure('progress', error);
    }
  }
  return {
    ...query, generated_at: now, truncated: selected.truncated, unavailable: [...unavailable],
    conversations: activityConversations(selected.segments, entries, now),
  };
}
