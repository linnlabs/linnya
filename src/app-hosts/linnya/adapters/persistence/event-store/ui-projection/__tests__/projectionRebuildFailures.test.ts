import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { CONVERSATION_SCHEMAS } from '../../conversation.schema';
import {
  hasConversationUiProjectionRebuildFailure,
  recordConversationUiProjectionRebuildFailure,
} from '../projectionRebuildFailures';
import { rebuildConversationUiProjection } from '../rebuildConversation';
import { readTail } from '../sqliteUiMessagesReader';

interface FailureRow {
  readonly conversation_id: string;
  readonly failed_at: number;
  readonly reason: string;
}

const databases: Database.Database[] = [];

function createDb(): Database.Database {
  const db = new Database(':memory:');
  databases.push(db);
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY); CREATE TABLE assets (id TEXT PRIMARY KEY);');
  for (const schema of CONVERSATION_SCHEMAS) db.exec(schema);
  return db;
}

function seedPendingConversation(db: Database.Database, conversationId: string): void {
  db.prepare('INSERT INTO conversations (conversation_id, created_at, last_event_at) VALUES (?, 1, 1)').run(conversationId);
  db.prepare(`
    INSERT INTO conversation_ui_projection_state (conversation_id, status, revision, last_event_rowid, rebuilt_at)
    VALUES (?, 'pending', 3, 0, NULL)
  `).run(conversationId);
}

function readFailures(db: Database.Database): FailureRow[] {
  return db.prepare<[], FailureRow>('SELECT * FROM conversation_ui_projection_failures ORDER BY conversation_id').all();
}

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

describe('UI read model 重建失败记录', () => {
  it('同一会话再次失败时只更新时间与原因，原因截短保存', () => {
    const db = createDb();
    seedPendingConversation(db, 'broken');
    seedPendingConversation(db, 'healthy');

    recordConversationUiProjectionRebuildFailure(db, 'broken', 'first failure', 10);
    recordConversationUiProjectionRebuildFailure(db, 'broken', 'x'.repeat(2_000), 20);

    expect(readFailures(db)).toEqual([{ conversation_id: 'broken', failed_at: 20, reason: 'x'.repeat(500) }]);
    expect(hasConversationUiProjectionRebuildFailure(db, 'broken')).toBe(true);
    expect(hasConversationUiProjectionRebuildFailure(db, 'healthy')).toBe(false);
  });

  it('会话已不存在时不写记录，也不抛出外键错误', () => {
    const db = createDb();
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);

    expect(() => recordConversationUiProjectionRebuildFailure(db, 'deleted', 'reason')).not.toThrow();
    expect(readFailures(db)).toEqual([]);
  });

  it('重建成功后在同一事务里清除记录，窗口恢复可读', () => {
    const db = createDb();
    seedPendingConversation(db, 'recovered');
    recordConversationUiProjectionRebuildFailure(db, 'recovered', 'old tool result shape');
    expect(readTail(db, 'recovered', 10).status).toBe('preparing');

    expect(rebuildConversationUiProjection(db, 'recovered').status).toBe('rebuilt');

    expect(hasConversationUiProjectionRebuildFailure(db, 'recovered')).toBe(false);
    expect(readTail(db, 'recovered', 10)).toMatchObject({ status: 'ready', messages: [] });
  });

  it('删除会话时级联删除记录', () => {
    const db = createDb();
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    seedPendingConversation(db, 'removed');
    recordConversationUiProjectionRebuildFailure(db, 'removed', 'reason');

    db.prepare('DELETE FROM conversations WHERE conversation_id = ?').run('removed');

    expect(readFailures(db)).toEqual([]);
  });
});
