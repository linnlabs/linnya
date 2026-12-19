import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '@linnya/foundation';
import type { runSupervisor } from '@linnlabs/linnkit/runtime-kernel';
import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import { CONVERSATION_RUN_KIND } from '../definitions/conversationRunKind';
import { notifyRunActivityChanged } from '../run-activity-signal';

type ListRunsFilter = runSupervisor.ListRunsFilter;
type RunRecord = runSupervisor.RunRecord;
type RunRegistryStore = runSupervisor.RunRegistryStore;
type RunStatus = runSupervisor.RunStatus;

interface RunRow {
  id: string;
  conversation_id: string;
  parent_run_id: string | null;
  agent_spec_id: string | null;
  status: string;
  current_node: string | null;
  start_ts: number;
  updated_ts: number | null;
  paused_ts: number | null;
  pause_reason: string | null;
  iterations_used: number | null;
  iteration_budget_json: string | null;
  error_json: string | null;
  metadata_json: string | null;
}

interface ExistingRunOwnerRow {
  standalone: number;
  conversation_id: string;
  status: string;
  paused_ts: number | null;
}

interface RunFactsRow {
  source: string;
}

function isRunStatus(value: string): value is RunStatus {
  return (
    value === 'pending' ||
    value === 'running' ||
    value === 'awaiting_user' ||
    value === 'paused' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'cancelled'
  );
}

function parseRecordJson(value: string | null): Record<string, unknown> | undefined {
  if (!value) return undefined;
  const parsed: unknown = JSON.parse(value);
  return isRecord(parsed) ? parsed : undefined;
}

function parseIterationBudget(value: string | null): RunRecord['iterationBudget'] {
  const parsed = parseRecordJson(value);
  if (!parsed) return undefined;
  const max = parsed.max;
  const refundable = parsed.refundable;
  if (typeof max !== 'number' || typeof refundable !== 'boolean') {
    return undefined;
  }
  return { max, refundable };
}

function parseError(value: string | null): RunRecord['errorIfAny'] {
  const parsed = parseRecordJson(value);
  if (!parsed) return undefined;
  const errorCode = parsed.errorCode;
  const message = parsed.message;
  const recoverable = parsed.recoverable;
  if (
    typeof errorCode !== 'string' ||
    typeof message !== 'string' ||
    typeof recoverable !== 'boolean'
  ) {
    return undefined;
  }
  return { errorCode, message, recoverable };
}

function toJson(value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(value);
}

function resolveEndTs(record: RunRecord): number | null {
  return record.status === 'completed' ||
    record.status === 'failed' ||
    record.status === 'cancelled'
    ? record.updatedAt
    : null;
}

function mapRowToRunRecord(row: RunRow): RunRecord {
  if (!isRunStatus(row.status)) {
    throw new Error(
      `[SQLiteRunRegistryStore] Unknown run status "${row.status}" for run ${row.id}`
    );
  }

  return {
    runId: RunIdSchema.parse(row.id),
    conversationId: row.conversation_id,
    parentRunId: row.parent_run_id === null ? undefined : RunIdSchema.parse(row.parent_run_id),
    agentSpecId: row.agent_spec_id ?? undefined,
    status: row.status,
    currentNode: row.current_node ?? undefined,
    startedAt: row.start_ts,
    updatedAt: row.updated_ts ?? row.start_ts,
    pausedAt: row.paused_ts ?? undefined,
    pauseReason: row.pause_reason ?? undefined,
    iterationsUsed: row.iterations_used ?? undefined,
    iterationBudget: parseIterationBudget(row.iteration_budget_json),
    errorIfAny: parseError(row.error_json),
    metadata: parseRecordJson(row.metadata_json),
  };
}

function matchesStatus(candidate: RunStatus, filter: ListRunsFilter['status']): boolean {
  if (filter === undefined) return true;
  return Array.isArray(filter) ? filter.includes(candidate) : candidate === filter;
}

// 仅 Supervisor 的控制面合并读取；EventStore、对话列表和活动投影只读有对话外键的 runs。
const stateColumns = [
  'agent_spec_id', 'status', 'current_node', 'start_ts', 'updated_ts', 'paused_ts',
  'pause_reason', 'iterations_used', 'iteration_budget_json', 'error_json', 'metadata_json',
] as const satisfies readonly (keyof RunRow)[];
const registryColumns = stateColumns.join(', ');
const stateValues = stateColumns.map(column => `@${column}`).join(', ');
// 首次登记时间与归属保持不变。两种运行使用相同的状态转移和 CAS 规则。
const updateState = stateColumns.filter(column => column !== 'start_ts')
  .map(column => `${column} = excluded.${column}`).join(', ');
const registryRows = `(
  SELECT id, conversation_id, parent_run_id, 0 AS standalone, ${registryColumns} FROM runs
  UNION ALL
  SELECT id, id AS conversation_id, NULL AS parent_run_id, 1 AS standalone, ${registryColumns}
  FROM standalone_agent_runs
)`;

export class SQLiteRunRegistryStore implements RunRegistryStore {
  private loadRecordStmt?: Database.Statement<[string], RunRow>;
  private existingOwnerStmt?: Database.Statement<[string], ExistingRunOwnerRow>;
  private saveRunStmt?: Database.Statement;
  private saveStandaloneStmt?: Database.Statement;
  private standaloneStmt?: Database.Statement<[string]>;
  private deleteFactsCheckStmt?: Database.Statement<[string, string], RunFactsRow>;
  private deleteRunStmt?: Database.Statement<[string], { conversation_id: string }>;

  constructor(private readonly db: Database.Database) {}

  private getLoadRecordStmt(): Database.Statement<[string], RunRow> {
    this.loadRecordStmt ??= this.db.prepare<[string], RunRow>(
      `SELECT * FROM ${registryRows} WHERE id = ?`
    );
    return this.loadRecordStmt;
  }

  private getExistingOwnerStmt(): Database.Statement<[string], ExistingRunOwnerRow> {
    this.existingOwnerStmt ??= this.db.prepare<[string], ExistingRunOwnerRow>(
      `
      SELECT conversation_id, status, paused_ts, standalone
      FROM ${registryRows}
      WHERE id = ?
      LIMIT 1
    `
    );
    return this.existingOwnerStmt;
  }

  isStandalone(runId: string): boolean {
    this.standaloneStmt ??= this.db.prepare<[string]>('SELECT 1 FROM standalone_agent_runs WHERE id = ?');
    return this.standaloneStmt.get(runId) !== undefined;
  }

  private saveRecord(record: RunRecord, standalone: boolean): void {
    const state = {
      id: record.runId,
      agent_spec_id: record.agentSpecId ?? null,
      status: record.status,
      current_node: record.currentNode ?? null,
      start_ts: record.startedAt,
      updated_ts: record.updatedAt,
      paused_ts: record.pausedAt ?? null,
      pause_reason: record.pauseReason ?? null,
      iterations_used: record.iterationsUsed ?? null,
      iteration_budget_json: toJson(record.iterationBudget),
      error_json: toJson(record.errorIfAny),
      metadata_json: toJson(record.metadata),
    } satisfies Pick<RunRow, 'id' | typeof stateColumns[number]>;
    if (standalone) {
      this.saveStandaloneStmt ??= this.db.prepare(`
        INSERT INTO standalone_agent_runs (id, ${registryColumns}) VALUES (@id, ${stateValues})
        ON CONFLICT(id) DO UPDATE SET ${updateState}`);
      this.saveStandaloneStmt.run(state);
      return;
    }
    this.saveRunStmt ??= this.db.prepare(`
      INSERT INTO runs (id, conversation_id, kind, parent_run_id, end_ts, ${registryColumns})
      VALUES (@id, @conversation_id, @kind, @parent_run_id, @end_ts, ${stateValues})
      ON CONFLICT(id) DO UPDATE SET
        parent_run_id = excluded.parent_run_id, end_ts = excluded.end_ts, ${updateState}`);
    this.saveRunStmt.run({
      ...state,
      conversation_id: record.conversationId,
      kind: CONVERSATION_RUN_KIND.AGENT,
      parent_run_id: record.parentRunId ?? null,
      end_ts: resolveEndTs(record),
    });
  }

  private getDeleteFactsCheckStmt(): Database.Statement<[string, string], RunFactsRow> {
    this.deleteFactsCheckStmt ??= this.db.prepare<[string, string], RunFactsRow>(
      `
      SELECT 'events' AS source FROM events WHERE run_id = ?
      UNION ALL
      SELECT 'ui_projection' AS source FROM conversation_ui_messages WHERE run_id = ?
      LIMIT 1
    `
    );
    return this.deleteFactsCheckStmt;
  }

  private getDeleteRunStmt(): Database.Statement<[string], { conversation_id: string }> {
    this.deleteRunStmt ??= this.db.prepare<[string], { conversation_id: string }>(
      'DELETE FROM runs WHERE id = ? RETURNING conversation_id'
    );
    return this.deleteRunStmt;
  }

  async save(record: RunRecord): Promise<void> {
    this.saveInTransaction(record);
  }

  async compareAndSwap(previous: RunRecord, next: RunRecord): Promise<boolean> {
    return this.compareAndSwapInTransaction(previous, next);
  }

  compareAndSwapInTransaction(previous: RunRecord, next: RunRecord): boolean {
    return createWorkspaceWriteTransaction(this.db, () => {
      // SQLite JSON 不保存 undefined；比较持久形态，不能把省略可选字段误判成并发写入。
      const current: unknown = JSON.parse(JSON.stringify(this.loadRecord(previous.runId)));
      const expected: unknown = JSON.parse(JSON.stringify(previous));
      if (previous.runId !== next.runId || !isDeepStrictEqual(current, expected)) return false;
      this.saveInTransaction(next);
      return true;
    })();
  }

  private assertExecutionOwner(record: RunRecord | null, runId: string, executionId: string): RunRecord {
    const canCommit =
      record?.status === 'running' ||
      (record?.status === 'paused' && record.pausedAt === undefined);
    if (!record || !canCommit || record.metadata?.executionId !== executionId) {
      throw new Error(
        `[SQLiteRunRegistryStore] execution ${executionId} no longer owns run ${runId}`
      );
    }
    return record;
  }

  /** 同一 SQLite 提交事务内校验 activation；暂停收口期间仍允许原执行保存安全边界。 */
  requireExecutionOwner(runId: string, executionId: string): RunRecord {
    return this.assertExecutionOwner(this.loadRecord(runId), runId, executionId);
  }

  /** 取消后由 execution-commit 核验原执行的收尾链；工具效果写入仍走严格 owner 检查。 */
  requireCheckpointExecutionOwner(runId: string, executionId: string): RunRecord {
    const record = this.loadRecord(runId);
    if (record?.status === 'cancelled' && record.metadata?.executionId === executionId) {
      return record;
    }
    return this.assertExecutionOwner(record, runId, executionId);
  }

  saveInTransaction(record: RunRecord): void {
    const existingOwner = this.getExistingOwnerStmt().get(record.runId);

    const standalone = record.metadata?.standalone === true;
    if (standalone && (record.parentRunId || record.conversationId !== record.runId)) {
      throw new Error('Standalone Agent requires its own root run scope');
    }
    if (existingOwner && (existingOwner.conversation_id !== record.conversationId ||
      Boolean(existingOwner.standalone) !== standalone)) {
      throw new Error(
        `[SQLiteRunRegistryStore] run ${record.runId} belongs to conversation ${existingOwner.conversation_id}, cannot save it for ${record.conversationId}`
      );
    }

    this.saveRecord(record, standalone);
    if (standalone) return;
    // 运行中会反复保存当前节点和迭代数；只有新运行、状态或暂停收口变化才影响对话的运行状态。
    if (
      !existingOwner
      || existingOwner.status !== record.status
      || existingOwner.paused_ts !== (record.pausedAt ?? null)
    ) {
      notifyRunActivityChanged(this.db, record.conversationId);
    }
  }

  async load(runId: string): Promise<RunRecord | null> {
    return this.loadRecord(runId);
  }

  /** 同步读用于在 SQLite 写事务内核对当前运行身份。 */
  loadRecord(runId: string): RunRecord | null {
    const row = this.getLoadRecordStmt().get(runId);
    return row ? mapRowToRunRecord(row) : null;
  }

  readExecutingForegroundRootId(conversationId: string): RunRecord['runId'] | null {
    const rows = this.db.prepare<[string], { id: string }>(`SELECT id FROM runs
      WHERE conversation_id = ? AND parent_run_id IS NULL
        AND status IN ('pending', 'running', 'awaiting_user')
        AND json_extract(metadata_json, '$.lane') = 'foreground'`).all(conversationId);
    if (rows.length > 1) throw new Error(`Conversation ${conversationId} has multiple active foreground runs`);
    return rows[0] ? RunIdSchema.parse(rows[0].id) : null;
  }

  async list(filter: ListRunsFilter = {}): Promise<{ runs: RunRecord[]; nextCursor?: string }> {
    const predicates: string[] = [];
    const parameters: Array<string | number> = [];
    if (filter.conversationId !== undefined) {
      predicates.push('conversation_id = ?');
      parameters.push(filter.conversationId);
    }
    if (filter.status !== undefined) {
      const statuses = Array.isArray(filter.status) ? filter.status : [filter.status];
      predicates.push(
        statuses.length === 0 ? '0 = 1' : `status IN (${statuses.map(() => '?').join(', ')})`
      );
      parameters.push(...statuses);
    }
    const whereClause = predicates.length === 0 ? '' : `WHERE ${predicates.join(' AND ')}`;
    const statement = this.db.prepare<Array<string | number>, RunRow>(
      `
      SELECT * FROM ${registryRows}
      ${whereClause}
      ORDER BY start_ts DESC, COALESCE(updated_ts, start_ts) DESC, id DESC
    `
    );
    // predicate 只由固定字段与占位符组成；按 conversation/status 查询不会先物化全表。
    const rows = statement.all(...parameters);

    const filtered = rows
      .map(mapRowToRunRecord)
      .filter(record => matchesStatus(record.status, filter.status))
      .filter(record =>
        filter.parentRunId === undefined ? true : record.parentRunId === filter.parentRunId
      )
      .filter(record =>
        filter.agentSpecId === undefined ? true : record.agentSpecId === filter.agentSpecId
      )
      .filter(record =>
        filter.startedAfter === undefined ? true : record.startedAt > filter.startedAfter
      )
      .filter(record =>
        filter.startedBefore === undefined ? true : record.startedAt < filter.startedBefore
      );

    const offset = filter.cursor ? Number.parseInt(filter.cursor, 10) : 0;
    const page =
      filter.limit === undefined
        ? filtered.slice(offset)
        : filtered.slice(offset, offset + filter.limit);
    const nextOffset = filter.limit === undefined ? undefined : offset + page.length;
    const nextCursor =
      nextOffset !== undefined && nextOffset < filtered.length ? String(nextOffset) : undefined;

    return { runs: page, nextCursor };
  }

  async delete(runId: string): Promise<void> {
    if (this.isStandalone(runId)) {
      this.db.prepare('DELETE FROM standalone_agent_runs WHERE id = ?').run(runId);
      return;
    }
    const fact = this.getDeleteFactsCheckStmt().get(runId, runId);
    if (fact) {
      throw new Error(
        `[SQLiteRunRegistryStore] run ${runId} owns ${fact.source} facts; delete it through the EventStore history workflow`
      );
    }
    const deleted = this.getDeleteRunStmt().get(runId);
    if (deleted) notifyRunActivityChanged(this.db, deleted.conversation_id);
  }
}
