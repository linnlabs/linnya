import { RunExecutionOutcome } from '@linnlabs/linnkit/contracts';
import type Database from 'better-sqlite3';
import type { ActivityWindow, WorkbenchExecutionMetric, WorkbenchExecutionTail } from '../../../application/workbench';
import { CONVERSATION_RUN_KIND } from '../definitions/conversationRunKind';

const identity = `r.id AS runId, r.agent_spec_id AS agentId, c.conversation_id AS conversationId,
  c.title, c.project_id AS projectId, p.name AS projectName`;
const membership = `JOIN conversations c ON c.conversation_id = r.conversation_id
  JOIN projects p ON p.id = c.project_id AND p.deleted_at IS NULL`;
// 展开时从项目进入对话、运行与结算索引。空项目和久未活动的项目也不用遍历其他项目的事件。
const projectRuns = `projects p CROSS JOIN conversations c ON c.project_id = p.id
  CROSS JOIN runs r ON r.conversation_id = c.conversation_id AND p.id = $project AND p.deleted_at IS NULL`;
const foreground = `r.kind = $kind AND r.parent_run_id IS NULL AND json_extract(r.metadata_json, '$.lane') = 'foreground'`;
function bindings({ from, to, project_id }: ActivityWindow) {
  return { from, to, project: project_id ?? null, kind: CONVERSATION_RUN_KIND.AGENT };
}
type ActivityBindings = [ReturnType<typeof bindings>];

const globalMetrics = `events e INDEXED BY idx_events_type_ts JOIN runs r ON r.id = e.run_id ${membership}`;
const projectMetrics = `${projectRuns} CROSS JOIN events e INDEXED BY idx_events_run_metric ON e.run_id = r.id`;
const metricFilter = `e.type = 'run_execution_metrics' AND ${foreground}`;
const metricFacts = `SELECT ${identity}, e.ts AS endedAt, json_extract(e.payload, '$.outcome') AS outcome,
      -- json_extract 会把布尔值变成 0 或 1，先按原始 JSON 类型取数。
      CASE WHEN json_type(e.payload, '$.duration_ms') IN ('integer', 'real')
        THEN json_extract(e.payload, '$.duration_ms') END AS durationMs`;

function parseMetric(row: WorkbenchExecutionMetric): WorkbenchExecutionMetric {
  return { ...row, outcome: RunExecutionOutcome.parse(row.outcome) };
}

/** 按结算时刻倒读，调用方遇到首条有效执行就停止。隔天续跑不能按根运行开始时刻定位。 */
export function* previousMetrics(db: Database.Database, query: ActivityWindow): Iterable<WorkbenchExecutionMetric> {
  // 空项目或久未活动的项目不能沿时间轴翻遍其他项目的历史。
  // 仅用项目的结算索引算时间上界，时长是否合法仍由分段规则判断。
  const scope = query.project_id === undefined ? 'AND e.ts < $from' : `AND c.project_id = $project AND e.ts <= (
    SELECT MAX(e.ts) FROM ${projectMetrics} WHERE ${metricFilter} AND e.ts < $from
  )`;
  const rows = db.prepare<ActivityBindings, WorkbenchExecutionMetric>(`
    ${metricFacts} FROM ${globalMetrics} WHERE ${metricFilter} ${scope} ORDER BY e.ts DESC
  `).iterate(bindings(query));
  for (const row of rows) yield parseMetric(row);
}

/** 不能给指标的结束时间加窗口上界，跨过右边界的执行也要交给应用层判交集。 */
export function readActivityMetrics(db: Database.Database, query: ActivityWindow): WorkbenchExecutionMetric[] {
  return db.prepare<ActivityBindings, WorkbenchExecutionMetric>(`
    ${metricFacts} FROM ${query.project_id === undefined ? globalMetrics : projectMetrics}
    WHERE ${metricFilter} AND e.ts >= $from AND r.start_ts < $to
  `).all(bindings(query)).map(parseMetric);
}

type TailRow = Omit<WorkbenchExecutionTail, 'pausedAt'> & { pausedAt: number | null };

/**
 * 只读最后一次结算之后的事实。交互答复随续跑落库，同一毫秒也能按 EventStore 追加顺序分开。
 * end_ts 只能排除早已结束的候选，恢复时写入的时间不能用来计算时长。
 */
export function readActivityTails(db: Database.Database, query: ActivityWindow): WorkbenchExecutionTail[] {
  const scoped = query.project_id !== undefined;
  const tailFacts = `
    SELECT ${identity}, r.status, r.start_ts AS startedAt,
      r.paused_ts AS pausedAt, last.ts AS lastEventAt,
      (SELECT next.ts FROM events next WHERE next.run_id = r.id AND next.rowid > (
        SELECT metric.rowid FROM events metric INDEXED BY idx_events_run_id
        WHERE metric.run_id = r.id AND metric.type = 'run_execution_metrics' ORDER BY metric.rowid DESC LIMIT 1
      ) ORDER BY next.rowid LIMIT 1) AS resumedAt
    FROM ${scoped ? projectRuns : 'runs r INDEXED BY idx_runs_end_ts'}
    LEFT JOIN events last ON last.rowid = (
      SELECT rowid FROM events WHERE run_id = r.id ORDER BY rowid DESC LIMIT 1
    )
    ${scoped ? '' : membership}
    WHERE r.start_ts < $to AND ${foreground} AND last.type IS NOT 'run_execution_metrics'`;
  // 分开两次范围查找。写成 OR 时 SQLite 会扫描整个结束时间索引，短窗口也要遍历所有旧运行。
  const sql = scoped
    ? `${tailFacts} AND (r.end_ts IS NULL OR r.end_ts >= $from)`
    : `${tailFacts} AND r.end_ts IS NULL UNION ALL ${tailFacts} AND r.end_ts >= $from`;
  return db.prepare<ActivityBindings, TailRow>(sql).all(bindings(query)).map(row => ({
    ...row, pausedAt: row.pausedAt ?? undefined,
  }));
}
