import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import { graph } from '@linnlabs/linnkit/runtime-kernel';
import { SQLiteRunRegistryStore } from '../run-registry';
import type { ToolResultReceiptPort } from '../../../application/run-resumption';

interface ReceiptRow {
  tool_name: string;
  result: string | null;
  atomic_owner: number;
}

/** 与领域 mutation 共用当前 SQLite 连接。不是按参数去重，key 是原 run + 原 tool call。 */
export class SqliteToolResultReceipts {
  constructor(private readonly db: Database.Database) {}

  read(runId: string, toolCallId: string, toolName: string): ReceiptRow | undefined {
    const row = this.db
      .prepare<
        [string, string],
        ReceiptRow
      >('SELECT tool_name, result, atomic_owner FROM agent_tool_results WHERE run_id = ? AND tool_call_id = ?')
      .get(runId, toolCallId);
    if (row && row.tool_name !== toolName)
      throw new graph.RunRecoveryBlockedError('Tool result identity mismatch');
    return row;
  }

  /** Host 单次调用的第一条正式决定绑定唯一 call。只有已交付的结果可通过，预留的空凭据不能通过。 */
  hasReturnedHostCall(runId: string, toolName: string): boolean {
    return Boolean(this.db.prepare<[string, string, string]>(`
      SELECT 1 FROM agent_tool_results
      WHERE run_id = ? AND tool_name = ? AND result IS NOT NULL
        AND tool_call_id = (
          SELECT json_extract(payload, '$.tool_call_id') FROM events
          WHERE run_id = ? AND type = 'tool_call_decision' ORDER BY rowid LIMIT 1
        )
    `).get(runId, toolName, runId));
  }

  forExecution(runId: string, executionId: string): ToolResultReceiptPort {
    const runs = new SQLiteRunRegistryStore(this.db);
    const requireCommittedCall = (callId: string, toolName: string) => {
      const checkpoint = this.db
        .prepare<
          [string],
          { state_json: string }
        >('SELECT state_json FROM engine_checkpoints WHERE conversation_id = ?')
        .get(runId);
      const state = checkpoint && graph.parseEngineCheckpoint(JSON.parse(checkpoint.state_json));
      // 并行组里多个调用同时在途，凭据只需属于其中之一；不能再要求“唯一在途调用”。
      if (
        !state?.local?.executingToolCallIds?.some(id => id === callId) ||
        !state.local.pendingToolCalls?.some(
          call => call.id === callId && call.function.name === toolName
        )
      ) {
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
      this.db
        .prepare(
          `INSERT INTO agent_tool_results (run_id, tool_call_id, tool_name, result, atomic_owner)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(run_id, tool_call_id) DO UPDATE SET result = excluded.result`
        )
        .run(runId, callId, toolName, result, atomic ? 1 : 0);
    };
    return {
      prepare: (callId, toolName) => {
        runs.requireExecutionOwner(runId, executionId);
        requireCommittedCall(callId, toolName);
        this.db
          .prepare(
            `INSERT INTO agent_tool_results (run_id, tool_call_id, tool_name, atomic_owner)
          VALUES (?, ?, ?, 1) ON CONFLICT(run_id, tool_call_id) DO NOTHING`
          )
          .run(runId, callId, toolName);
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
