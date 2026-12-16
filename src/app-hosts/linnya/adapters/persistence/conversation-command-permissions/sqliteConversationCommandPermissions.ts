import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import {
  CommandPermissionSettingsUpdateV1Schema,
  ConversationCommandPermissionSelectionSchema,
  type CommandPermissionSettingsUpdateV1,
  type ConversationCommandPermissionChange,
} from '@app/schemas/commands';

import type {
  ConversationCommandPermissionPersistencePort,
  ConversationPermissionTarget,
  StoredConversationPermissionSelection,
} from '../../../application/conversation-command-permissions';
import { materializeConversation } from '../event-store/functions/materializeConversation';
import { readConversationLastEventRowId, type PersistedCommandPermissionChange } from './commandPermissionChangeFacts';

type StoredTarget = ConversationPermissionTarget & { readonly created_at: number };

export class SqliteConversationCommandPermissions implements ConversationCommandPermissionPersistencePort {
  /** projectChange 在写入事务内把变更投影成时间线记录行（由事件库的界面投影负责）。 */
  constructor(
    private readonly db: Database.Database,
    private readonly projectChange: (fact: PersistedCommandPermissionChange) => void,
  ) {
    // 兼容已创建旧版 pending_command_permission_reduction 表的已有数据库，幂等补齐定时任务计数列。
    const columns = this.db
      .prepare<[], { name: string }>('PRAGMA table_info(pending_command_permission_reduction)')
      .all();
    if (columns.length > 0 && !columns.some(column => column.name === 'scheduled_task_count')) {
      this.db.exec('ALTER TABLE pending_command_permission_reduction ADD COLUMN scheduled_task_count INTEGER NOT NULL DEFAULT 0');
    }
  }

  loadSelections(): readonly StoredConversationPermissionSelection[] {
    return this.db.prepare<[], StoredConversationPermissionSelection>(`
      SELECT p.conversation_id, p.permission_level, p.revision, c.created_at
      FROM conversation_command_permissions p JOIN conversations c USING (conversation_id)
    `).all().map(({ conversation_id, created_at, ...value }) => ({
      conversation_id,
      created_at,
      ...ConversationCommandPermissionSelectionSchema.parse(value),
    }));
  }

  resolveTarget(conversationId: string): StoredTarget | null {
    return this.db.prepare<[string], StoredTarget>(`
      SELECT conversation_id, project_id, created_at FROM conversations WHERE conversation_id = ?
    `).get(conversationId) ?? null;
  }

  materializeConversation(target: ConversationPermissionTarget, createdAt: number): void {
    materializeConversation(this.db, { conversationId: target.conversation_id, projectId: target.project_id, at: createdAt });
  }

  writeChange(conversationId: string, change: ConversationCommandPermissionChange): void {
    this.db.prepare(`
      INSERT INTO conversation_command_permissions (conversation_id, permission_level, revision)
      VALUES (?, ?, ?)
      ON CONFLICT(conversation_id) DO UPDATE SET
        permission_level = excluded.permission_level, revision = excluded.revision
    `).run(conversationId, change.next_selection, change.revision);
    const fact: PersistedCommandPermissionChange = {
      conversationId,
      anchorEventRowId: readConversationLastEventRowId(this.db, conversationId),
      change,
    };
    this.db.prepare(`
      INSERT INTO conversation_command_permission_changes (conversation_id, revision, anchor_event_rowid, fact)
      VALUES (?, ?, ?, ?)
    `).run(conversationId, change.revision, fact.anchorEventRowId, JSON.stringify(change));
    this.projectChange(fact);
  }

  savePendingReduction(update: CommandPermissionSettingsUpdateV1, changedCount: number, scheduledTaskCount = 0): void {
    this.db.prepare(`
      INSERT INTO pending_command_permission_reduction (singleton, update_json, changed_count, scheduled_task_count)
      VALUES (1, ?, ?, ?)
    `).run(JSON.stringify(update), changedCount, scheduledTaskCount);
  }

  readPendingReduction() {
    const row = this.db.prepare<[], { update_json: string; changed_count: number; scheduled_task_count: number }>(`
      SELECT update_json, changed_count, scheduled_task_count FROM pending_command_permission_reduction WHERE singleton = 1
    `).get();
    return row && {
      update: CommandPermissionSettingsUpdateV1Schema.parse(JSON.parse(row.update_json)),
      changedCount: row.changed_count,
      scheduledTaskCount: row.scheduled_task_count,
    };
  }

  clearPendingReduction(): void {
    this.db.prepare('DELETE FROM pending_command_permission_reduction WHERE singleton = 1').run();
  }

  transact<T>(write: () => T): T {
    return createWorkspaceWriteTransaction(this.db, write)();
  }
}
