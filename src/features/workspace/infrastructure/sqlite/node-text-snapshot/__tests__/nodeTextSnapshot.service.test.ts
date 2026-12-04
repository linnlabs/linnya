import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { CORE_SCHEMAS } from '../../schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from '../../schemas/node-text-snapshot.schema';
import {
  hasWorkspaceNodeTextSnapshot,
  readWorkspaceNodeTextSnapshot,
  saveWorkspaceNodeTextSnapshot,
} from '../nodeTextSnapshot.service';

function createDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const sql of [...CORE_SCHEMAS, ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS]) {
    db.exec(sql);
  }
  const now = Date.now();
  db.prepare(`
    INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, icon, created_at, updated_at)
    VALUES ('node-1', NULL, NULL, 'slides', 'deck.slides', NULL, ?, ?)
  `).run(now, now);
  return db;
}

describe('nodeTextSnapshot.service', () => {
  it('saves, reads, and checks snapshot existence without fetching text payload', () => {
    const db = createDb();
    try {
      expect(hasWorkspaceNodeTextSnapshot(db, 'node-1')).toBe(false);
      expect(readWorkspaceNodeTextSnapshot(db, 'node-1')).toBeNull();

      const largeText = 'Slide content line.\n'.repeat(5000);
      saveWorkspaceNodeTextSnapshot({
        db,
        nodeId: 'node-1',
        contentType: 'text/plain',
        text: largeText,
        sourcePluginId: 'slides',
        sourceNodeType: 'slides',
        updatedAt: 123456,
      });

      const preparedSql: string[] = [];
      const spyDb = {
        prepare: (sql: string) => {
          preparedSql.push(sql);
          return db.prepare(sql);
        },
      };

      expect(hasWorkspaceNodeTextSnapshot(spyDb, 'node-1')).toBe(true);
      expect(hasWorkspaceNodeTextSnapshot(spyDb, 'missing-node')).toBe(false);
      expect(preparedSql).toHaveLength(2);
      for (const sql of preparedSql) {
        expect(sql).toContain('SELECT 1');
        expect(sql).not.toMatch(/\btext\b/i);
      }

      const loaded = readWorkspaceNodeTextSnapshot(db, 'node-1');
      expect(loaded).toEqual({
        nodeId: 'node-1',
        contentType: 'text/plain',
        text: largeText,
        sourcePluginId: 'slides',
        sourceNodeType: 'slides',
        updatedAt: 123456,
      });
    } finally {
      db.close();
    }
  });
});
