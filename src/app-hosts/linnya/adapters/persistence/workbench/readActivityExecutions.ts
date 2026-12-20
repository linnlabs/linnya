import { RunExecutionOutcome } from '@linnlabs/linnkit/contracts';
import type { WorkbenchActivityQuery } from '@app/schemas/workbench';
import type Database from 'better-sqlite3';
import type { WorkbenchExecutionMetric, WorkbenchExecutionTail } from '../../../application/workbench';
import { CONVERSATION_RUN_KIND } from '../definitions/conversationRunKind';

const identity = `r.id AS runId, r.agent_spec_id AS agentId, c.conversation_id AS conversationId,
  c.title, c.project_id AS projectId`;
const membership = `JOIN conversations c ON c.conversation_id = r.conversation_id
  JOIN projects p ON p.id = c.project_id AND p.deleted_at IS NULL`;
const foreground = `r.kind = $kind AND r.parent_run_id IS NULL AND json_extract(r.metadata_json, '$.lane') = 'foreground'`;
type ActivityBindings = [WorkbenchActivityQuery & { kind: typeof CONVERSATION_RUN_KIND.AGENT }];

/** 不能给指标的结束时间加窗口上界，跨过右边界的执行也要交给应用层判交集。 */
export function readActivityMetrics(db: Database.Database, query: WorkbenchActivityQuery): WorkbenchExecutionMetric[] {
  return db.prepare<ActivityBindings, WorkbenchExecutionMetric>(`
    SELECT ${identity}, e.ts AS endedAt, json_extract(e.payload, '$.outcome') AS outcome,
      -- json_extract 会把布尔值变成 0 或 1，先按原始 JSON 类型取数。
      CASE WHEN json_type(e.payload, '$.duration_ms') IN ('integer', 'real')
        THEN json_extract(e.payload, '$.duration_ms') END AS durationMs
    FROM events e INDEXED BY idx_events_type_ts JOIN runs r ON r.id = e.run_id
    ${membership}
    WHERE e.type = 'run_execution_metrics' AND e.ts >= $from AND r.start_ts < $to AND ${foreground}
  `).all({ ...query, kind: CONVERSATION_RUN_KIND.AGENT }).map(row => ({
    ...row, outcome: RunExecutionOutcome.parse(row.outcome),
  }));
}

type TailRow = Omit<WorkbenchExecutionTail, 'pausedAt'> & { pausedAt: number | null };

/**
 * 只读最后一次结算之后的事实。交互答复随续跑落库，同一毫秒也能按 EventStore 追加顺序分开。
 * end_ts 只能排除早已结束的候选，恢复时写入的时间不能用来计算时长。
 */
export function readActivityTails(db: Database.Database, query: WorkbenchActivityQuery): WorkbenchExecutionTail[] {
  return db.prepare<ActivityBindings, TailRow>(`
    SELECT ${identity}, r.status, r.start_ts AS startedAt,
      r.paused_ts AS pausedAt, last.ts AS lastEventAt,
      (SELECT next.ts FROM events next WHERE next.run_id = r.id AND next.rowid > (
        SELECT metric.rowid FROM events metric INDEXED BY idx_events_run_id
        WHERE metric.run_id = r.id AND metric.type = 'run_execution_metrics' ORDER BY metric.rowid DESC LIMIT 1
      ) ORDER BY next.rowid LIMIT 1) AS resumedAt
    FROM runs r
    LEFT JOIN events last ON last.rowid = (
      SELECT rowid FROM events WHERE run_id = r.id ORDER BY rowid DESC LIMIT 1
    )
    ${membership}
    WHERE r.start_ts < $to AND (r.end_ts IS NULL OR r.end_ts >= $from) AND ${foreground}
      AND last.type IS NOT 'run_execution_metrics'
  `).all({ ...query, kind: CONVERSATION_RUN_KIND.AGENT }).map(row => ({
    ...row, pausedAt: row.pausedAt ?? undefined,
  }));
}
