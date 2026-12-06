import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import { isRecord } from '@linnya/foundation';
import { graph } from '@linnlabs/linnkit/runtime-kernel';
import { SQLiteRunRegistryStore } from '../run-registry';
import type { ToolResultReceiptPort } from '../../../application/run-resumption';

interface ReceiptRow {
  tool_name: string;
  result: string | null;
  atomic_owner: number;
}

interface CheckpointToolIntentRow {
  executing_ids_type: string | null;
  executing_ids_json: string | null;
  legacy_executing_id_type: string | null;
  legacy_executing_id: string | null;
  pending_calls_type: string | null;
  pending_calls_json: string | null;
}

/** 与领域 mutation 共用当前 SQLite 连接。不是按参数去重，key 是原 run + 原 tool call。 */
export class SqliteToolResultReceipts {
  private readonly runs: SQLiteRunRegistryStore;
  private readStmt?: Database.Statement<[string, string], ReceiptRow>;
  private hasReturnedHostCallStmt?: Database.Statement<[string, string, string]>;
  private checkpointIntentStmt?: Database.Statement<[string], CheckpointToolIntentRow>;
  private prepareStmt?: Database.Statement<[string, string, string]>;
  private saveStmt?: Database.Statement<[string, string, string, string, number]>;

  constructor(private readonly db: Database.Database) {
    this.runs = new SQLiteRunRegistryStore(db);
  }

  private getReadStmt(): Database.Statement<[string, string], ReceiptRow> {
    this.readStmt ??= this.db.prepare<[string, string], ReceiptRow>(
      'SELECT tool_name, result, atomic_owner FROM agent_tool_results WHERE run_id = ? AND tool_call_id = ?'
    );
    return this.readStmt;
  }

  private getHasReturnedHostCallStmt(): Database.Statement<[string, string, string]> {
    this.hasReturnedHostCallStmt ??= this.db.prepare<[string, string, string]>(`
      SELECT 1 FROM agent_tool_results
      WHERE run_id = ? AND tool_name = ? AND result IS NOT NULL
        AND tool_call_id = (
          SELECT json_extract(payload, '$.tool_call_id') FROM events
          WHERE run_id = ? AND type = 'tool_call_decision' ORDER BY rowid LIMIT 1
        )
    `);
    return this.hasReturnedHostCallStmt;
  }

  private getCheckpointIntentStmt(): Database.Statement<[string], CheckpointToolIntentRow> {
    this.checkpointIntentStmt ??= this.db.prepare<[string], CheckpointToolIntentRow>(`
      SELECT
        json_type(state_json, '$.local.executingToolCallIds') AS executing_ids_type,
        json_extract(state_json, '$.local.executingToolCallIds') AS executing_ids_json,
        json_type(state_json, '$.local.executingToolCallId') AS legacy_executing_id_type,
        json_extract(state_json, '$.local.executingToolCallId') AS legacy_executing_id,
        json_type(state_json, '$.local.pendingToolCalls') AS pending_calls_type,
        json_extract(state_json, '$.local.pendingToolCalls') AS pending_calls_json
      FROM engine_checkpoints
      WHERE conversation_id = ?
    `);
    return this.checkpointIntentStmt;
  }

  private getPrepareStmt(): Database.Statement<[string, string, string]> {
    this.prepareStmt ??= this.db.prepare<[string, string, string]>(
      `INSERT INTO agent_tool_results (run_id, tool_call_id, tool_name, atomic_owner)
        VALUES (?, ?, ?, 1) ON CONFLICT(run_id, tool_call_id) DO NOTHING`
    );
    return this.prepareStmt;
  }

  private getSaveStmt(): Database.Statement<[string, string, string, string, number]> {
    this.saveStmt ??= this.db.prepare<[string, string, string, string, number]>(
      `INSERT INTO agent_tool_results (run_id, tool_call_id, tool_name, result, atomic_owner)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(run_id, tool_call_id) DO UPDATE SET result = excluded.result`
    );
    return this.saveStmt;
  }

  read(runId: string, toolCallId: string, toolName: string): ReceiptRow | undefined {
    const row = this.getReadStmt().get(runId, toolCallId);
    if (row && row.tool_name !== toolName)
      throw new graph.RunRecoveryBlockedError('Tool result identity mismatch');
    return row;
  }

  /** Host 单次调用的第一条正式决定绑定唯一 call。只有已交付的结果可通过，预留的空凭据不能通过。 */
  hasReturnedHostCall(runId: string, toolName: string): boolean {
    return Boolean(this.getHasReturnedHostCallStmt().get(runId, toolName, runId));
  }

  forExecution(runId: string, executionId: string): ToolResultReceiptPort {
    const runs = this.runs;
    const requireCommittedCall = (callId: string, toolName: string) => {
      // 仅提取在途工具调用意图字段，避免每次工具 prepare/commit 全量反序列化与校验整段对话历史。
      const intent = this.getCheckpointIntentStmt().get(runId);
      if (!intent) {
        throw new graph.RunRecoveryBlockedError('Tool result has no committed execution intent');
      }
      if (intent.executing_ids_type !== null && intent.legacy_executing_id_type !== null) {
        throw new Error('Checkpoint must not carry both executingToolCallId and executingToolCallIds');
      }
      let hasExecutingCall = false;
      if (intent.legacy_executing_id_type === 'text') {
        hasExecutingCall = intent.legacy_executing_id === callId;
      } else if (intent.executing_ids_type === 'array' && typeof intent.executing_ids_json === 'string') {
        const parsedIds: unknown = JSON.parse(intent.executing_ids_json);
        hasExecutingCall = Array.isArray(parsedIds) && parsedIds.some(id => id === callId);
      }
      if (!hasExecutingCall || intent.pending_calls_type !== 'array' || typeof intent.pending_calls_json !== 'string') {
        throw new graph.RunRecoveryBlockedError('Tool result has no committed execution intent');
      }
      const parsedCalls: unknown = JSON.parse(intent.pending_calls_json);
      // 并行组里多个调用同时在途，凭据只需属于其中之一；不能再要求“唯一在途调用”。
      const hasPendingCall = Array.isArray(parsedCalls) && parsedCalls.some(
        call =>
          isRecord(call) &&
          call.id === callId &&
          call.type === 'function' &&
          isRecord(call.function) &&
          call.function.name === toolName &&
          typeof call.function.arguments === 'string'
      );
      if (!hasPendingCall) {
        throw new graph.RunRecoveryBlockedError('Tool result has no committed execution intent');
      }
    };
    const save = (callId: string, toolName: string, result: string, atomic: boolean) => {
      const run = atomic
        ? runs.requireExecutionOwner(runId, executionId)
        : runs.requireCheckpointExecutionOwner(runId, executionId);
      requireCommittedCall(callId, toolName);
      const previous = this.read(runId, callId, toolName);
      if (previous?.result !== null && previous?.result !== undefined) {
        if (previous.result !== result)
          throw new graph.RunRecoveryBlockedError('Original tool result cannot be overwritten');
        return;
      }
      // 显式取消不可继续，不再保存供重启恢复的 receipt；真实返回值仍交给 Graph
      // 按原调用结算 tool_output。只允许同 execution 的原在途调用，动作写入不放行。
      if (run.status === 'cancelled') return;
      if (atomic && (!this.db.inTransaction || previous?.atomic_owner !== 1)) {
        throw new Error('Owner result must commit with its prepared mutation transaction');
      }
      this.getSaveStmt().run(runId, callId, toolName, result, atomic ? 1 : 0);
    };
    return {
      prepare: (callId, toolName) => {
        runs.requireExecutionOwner(runId, executionId);
        requireCommittedCall(callId, toolName);
        this.getPrepareStmt().run(runId, callId, toolName);
      },
      commit: (callId, toolName, result) => save(callId, toolName, result, true),
      returned: (callId, toolName, result) => {
        try {
          createWorkspaceWriteTransaction(this.db, () => save(callId, toolName, result, false))();
        } catch (cause) {
          throw new graph.RunRecoveryBlockedError(
            `Tool result could not be committed: ${cause instanceof Error ? cause.message : 'storage error'}`
          );
        }
      },
    };
  }
}
