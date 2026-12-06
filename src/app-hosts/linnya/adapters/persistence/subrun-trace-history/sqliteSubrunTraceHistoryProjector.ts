import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import type { SubRunTraceEvent } from '@linnlabs/linnkit/contracts';
import type { SubrunTraceHistoryProjectorPort } from './definitions/subrunTraceHistory';
import {
  encodeSubrunTraceHistoryPayload,
  isDurableSubrunTraceEvent,
} from './functions/subrunTraceHistoryPayload';
import { encodeSubrunTraceBody } from './functions/subrunTraceBodyStorage';
import { SqliteConversationCitationFactIndex } from '../event-store/ui-projection/sqliteCitationFactIndex';
import { SqliteUiProjectionApplier } from '../event-store/ui-projection/sqliteApplier';

interface SubrunTraceBindingRow {
  readonly conversation_id: string;
  readonly turn_id: string;
  readonly parent_run_id: string | null;
  readonly parent_tool_call_id: string;
  readonly subrun_parent_id: string | null;
}

const MAX_CACHED_SUBRUN_BINDINGS = 512;

/**
 * 实时 trace 与历史 read model 在 Host 边界分流。这里只接收已经 admission 的 trace，
 * 因而 source_event_id、parent/subrun 绑定和时间顺序都来自正式 Runtime 事实。
 */
export class SqliteSubrunTraceHistoryProjector implements SubrunTraceHistoryProjectorPort {
  private readonly citationFactIndex: SqliteConversationCitationFactIndex;
  private readonly uiProjection: SqliteUiProjectionApplier;
  private readonly knownBindings = new Map<string, SubrunTraceBindingRow>();
  private readBindingStmt: Database.Statement<[string], SubrunTraceBindingRow> | null = null;
  private insertRunStmt: Database.Statement | null = null;
  private insertItemStmt: Database.Statement | null = null;

  constructor(private readonly db: Database.Database) {
    this.citationFactIndex = new SqliteConversationCitationFactIndex(db);
    this.uiProjection = new SqliteUiProjectionApplier(db);
  }

  project(event: SubRunTraceEvent): void {
    const durable = isDurableSubrunTraceEvent(event);
    if (!durable) {
      const cachedBinding = this.knownBindings.get(event.subrun_id);
      if (cachedBinding) {
        this.requireMatchingBinding(cachedBinding, event);
        // 已知不可变归属的流式增量直接内存校验后返回，避免逐 token 触发 SQLite 查询。
        return;
      }
    }

    const binding = this.readBinding(event.subrun_id);
    if (binding) {
      this.rememberBinding(event.subrun_id, binding);
      this.requireMatchingBinding(binding, event);
      // chunk 不持久化；首帧只建立身份，此后逐帧不写表、不增加 UI revision。
      if (!durable) return;
    }

    const insertedBinding: SubrunTraceBindingRow = {
      conversation_id: event.conversation_id,
      turn_id: event.turn_id,
      parent_run_id: event.run_id ?? null,
      parent_tool_call_id: event.parent_tool_call_id,
      subrun_parent_id: event.subrun_parent_id ?? null,
    };

    const transaction = createWorkspaceWriteTransaction(this.db, () => {
      if (!binding) {
        this.getInsertRunStmt().run(
          event.subrun_id,
          insertedBinding.conversation_id,
          insertedBinding.turn_id,
          insertedBinding.parent_run_id,
          insertedBinding.parent_tool_call_id,
          insertedBinding.subrun_parent_id,
          event.timestamp
        );
      }

      if (durable) {
        const payload = JSON.stringify(encodeSubrunTraceHistoryPayload(event));
        const storedPayload = encodeSubrunTraceBody(this.db, event.kind, event.subrun_id, event.source_event_id, payload);
        this.getInsertItemStmt().run(
          event.subrun_id,
          event.source_event_id,
          event.kind,
          event.timestamp,
          storedPayload
        );
      }

      const parentChanged = event.run_id !== undefined && this.uiProjection.projectSubrunSummary(
        event.conversation_id, event.run_id, event.parent_tool_call_id,
      );
      const citationsChanged = durable && this.citationFactIndex.projectSubrunToolOutput(event);
      if (parentChanged || citationsChanged) {
        // 父索引与 citation sidecar 同属一次紧凑历史提交，只发布一个新 revision。
        this.uiProjection.bumpProjectionRevision(event.conversation_id);
      }
    });

    transaction();
    if (!binding) {
      this.rememberBinding(event.subrun_id, insertedBinding);
    }
  }

  private rememberBinding(subrunId: string, binding: SubrunTraceBindingRow): void {
    if (this.knownBindings.has(subrunId)) {
      this.knownBindings.delete(subrunId);
    } else if (this.knownBindings.size >= MAX_CACHED_SUBRUN_BINDINGS) {
      const oldestKey = this.knownBindings.keys().next().value;
      if (oldestKey !== undefined) this.knownBindings.delete(oldestKey);
    }
    this.knownBindings.set(subrunId, binding);
  }

  private readBinding(subrunId: string): SubrunTraceBindingRow | undefined {
    if (!this.readBindingStmt) {
      this.readBindingStmt = this.db.prepare<[string], SubrunTraceBindingRow>(`
        SELECT conversation_id, turn_id, parent_run_id, parent_tool_call_id, subrun_parent_id
        FROM subrun_trace_runs WHERE subrun_id = ?
      `);
    }
    return this.readBindingStmt.get(subrunId);
  }

  private getInsertRunStmt(): Database.Statement {
    if (!this.insertRunStmt) {
      this.insertRunStmt = this.db.prepare(`
        INSERT INTO subrun_trace_runs (
          subrun_id,
          conversation_id,
          turn_id,
          parent_run_id,
          parent_tool_call_id,
          subrun_parent_id,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
    }
    return this.insertRunStmt;
  }

  private getInsertItemStmt(): Database.Statement {
    if (!this.insertItemStmt) {
      this.insertItemStmt = this.db.prepare(`
        INSERT INTO subrun_trace_items (subrun_id, source_event_id, kind, timestamp, payload_json)
        VALUES (?, ?, ?, ?, ?)
      `);
    }
    return this.insertItemStmt;
  }

  private requireMatchingBinding(binding: SubrunTraceBindingRow, event: SubRunTraceEvent): void {
    if (binding.conversation_id !== event.conversation_id
      || binding.turn_id !== event.turn_id
      || binding.parent_run_id !== (event.run_id ?? null)
      || binding.parent_tool_call_id !== event.parent_tool_call_id
      || binding.subrun_parent_id !== (event.subrun_parent_id ?? null)) {
      throw new Error(`[SubrunTraceHistory] subrun ${event.subrun_id} 与既有不可变归属绑定冲突`);
    }
  }
}
