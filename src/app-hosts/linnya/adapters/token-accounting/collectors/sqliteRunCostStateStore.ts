import type Database from 'better-sqlite3';
import {
  RunCostStateSchema,
  type RunCostState,
  type RunCostStateStore,
} from '../definitions/runCostState';

export class SqliteRunCostStateStore implements RunCostStateStore {
  private loadStmt?: Database.Statement<[string], { state_json: string }>;
  private saveStmt?: Database.Statement<[string, string]>;

  constructor(
    private readonly db: Database.Database,
    private readonly table: 'agent_run_costs' | 'standalone_agent_run_costs' = 'agent_run_costs',
  ) {}

  load(runId: string): RunCostState | null {
    this.loadStmt ??= this.db.prepare<[string], { state_json: string }>(
      `SELECT state_json FROM ${this.table} WHERE run_id = ?`
    );
    const row = this.loadStmt.get(runId);
    return row ? RunCostStateSchema.parse(JSON.parse(row.state_json)) : null;
  }

  save(runId: string, state: RunCostState): void {
    this.saveStmt ??= this.db.prepare<[string, string]>(
      `INSERT INTO ${this.table} (run_id, state_json) VALUES (?, ?)
      ON CONFLICT(run_id) DO UPDATE SET state_json = excluded.state_json`
    );
    this.saveStmt.run(runId, JSON.stringify(RunCostStateSchema.parse(state)));
  }
}

/** 由登记处判定费用归属，不依赖运行编号格式，更不能在外键失败后换表重写。 */
export function createWorkspaceRunCostStore(
  db: Database.Database,
  isStandalone: (runId: string) => boolean,
): RunCostStateStore {
  const conversation = new SqliteRunCostStateStore(db);
  const standalone = new SqliteRunCostStateStore(db, 'standalone_agent_run_costs');
  const ledger = (runId: string) => isStandalone(runId) ? standalone : conversation;
  return {
    load: runId => ledger(runId).load(runId),
    save: (runId, state) => ledger(runId).save(runId, state),
  };
}
