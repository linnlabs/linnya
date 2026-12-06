import type Database from 'better-sqlite3';
import {
  RunCostStateSchema,
  type RunCostState,
  type RunCostStateStore,
} from '../definitions/runCostState';

export class SqliteRunCostStateStore implements RunCostStateStore {
  private loadStmt?: Database.Statement<[string], { state_json: string }>;
  private saveStmt?: Database.Statement<[string, string]>;

  constructor(private readonly db: Database.Database) {}

  load(runId: string): RunCostState | null {
    this.loadStmt ??= this.db.prepare<[string], { state_json: string }>(
      'SELECT state_json FROM agent_run_costs WHERE run_id = ?'
    );
    const row = this.loadStmt.get(runId);
    return row ? RunCostStateSchema.parse(JSON.parse(row.state_json)) : null;
  }

  save(runId: string, state: RunCostState): void {
    this.saveStmt ??= this.db.prepare<[string, string]>(
      `INSERT INTO agent_run_costs (run_id, state_json) VALUES (?, ?)
      ON CONFLICT(run_id) DO UPDATE SET state_json = excluded.state_json`
    );
    this.saveStmt.run(runId, JSON.stringify(RunCostStateSchema.parse(state)));
  }
}
