import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { generateRuntimeEventId } from '@linnlabs/linnkit/contracts';
import type { InboxItem, InboxOverviewItem, InboxSettings } from '@app/schemas/inbox';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import { InboxRequestError, type InboxStore } from '../../../application/inbox';

const itemFields = `id, project_id, source, account, external_id, direction, title, sender, summary, url,
  occurred_at, received_at, read_at, handled_at, conversation_id,
  CASE WHEN delivered_at IS NOT NULL THEN 'delivered'
    WHEN conversation_id IS NOT NULL THEN 'pending' ELSE 'none' END AS delivery`;

function statusFilter(status: 'pending' | 'handled' | 'all' | undefined) {
  if (status === 'pending') return ' AND handled_at IS NULL';
  if (status === 'handled') return ' AND handled_at IS NOT NULL';
  return '';
}

export function createSqliteInbox(db: Database.Database, clock: () => number = Date.now): InboxStore {
  function settings(projectId: string): InboxSettings {
    const row = db.prepare<[string], { muted: number; conversation_id: string | null }>(
      'SELECT muted, conversation_id FROM project_inbox_settings WHERE project_id = ?',
    ).get(projectId);
    return { muted: row?.muted === 1, conversation_id: row?.conversation_id ?? null };
  }

  function item(projectId: string, itemId: string) {
    return db.prepare<[string, string], InboxItem>(
      `SELECT ${itemFields} FROM project_inbox WHERE project_id = ? AND id = ?`,
    ).get(projectId, itemId);
  }

  return {
    write: operation => createWorkspaceWriteTransaction(db, operation)(),
    projectAvailable: project => Boolean(db.prepare('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL').get(project)),
    canDeliver: (project, conversation) => Boolean(db.prepare(
      'SELECT 1 FROM conversations WHERE project_id = ? AND conversation_id = ?',
    ).get(project, conversation)),
    settings,
    item,
    configure(input) {
      const previous = settings(input.project_id);
      const next = { muted: input.muted ?? previous.muted,
        conversation_id: input.conversation_id === undefined ? previous.conversation_id : input.conversation_id };
      db.prepare(`INSERT INTO project_inbox_settings(project_id, muted, conversation_id) VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET muted = excluded.muted, conversation_id = excluded.conversation_id`)
        .run(input.project_id, Number(next.muted), next.conversation_id);
      return next;
    },
    insert(projectId, entry, target) {
      const id = randomUUID();
      const now = clock();
      const result = db.prepare(`INSERT INTO project_inbox(id, project_id, source, account, external_id, direction,
        title, sender, summary, url, occurred_at, received_at, conversation_id, event_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, source, account, external_id) DO NOTHING`)
        .run(id, projectId, entry.source, entry.account, entry.external_id, entry.direction,
          entry.title, entry.sender ?? null, entry.summary ?? null, entry.url ?? null, entry.occurred_at ?? now, now,
          target, target ? generateRuntimeEventId() : null);
      if (result.changes === 1) return { id, status: 'created' };
      const existing = db.prepare<[string, string, string, string], { id: string }>(
        'SELECT id FROM project_inbox WHERE project_id = ? AND source = ? AND account = ? AND external_id = ?',
      ).get(projectId, entry.source, entry.account, entry.external_id);
      if (!existing) throw new Error('Inbox identity disappeared inside the receipt transaction');
      return { id: existing.id, status: 'duplicate' };
    },
    // 游标保留上页的排序边界，不再反查可能已被永久清除的原件。序号只用于同毫秒内排序。
    overview({ project_id: project, cursor, status = 'all', limit = 50, order = 'newest' }) {
      const column = status === 'handled' ? 'handled_at' : 'received_at';
      const scope = [order, status, project].join(':');
      const ascending = order === 'oldest';
      const direction = ascending ? 'ASC' : 'DESC';
      const params: (string | number)[] = [];
      let filter = statusFilter(status);
      if (project) {
        filter += ' AND i.project_id = ?';
        params.push(project);
      }
      if (cursor) {
        const [time, ordinal, ...identity] = cursor.split(':');
        if (identity.join(':') !== scope || !/^\d+$/.test(time) || !/^\d+$/.test(ordinal)
          || !Number.isSafeInteger(Number(time)) || !Number.isSafeInteger(Number(ordinal))) {
          throw new InboxRequestError('invalid_cursor');
        }
        filter += ` AND (i.${column}, i.ordinal) ${ascending ? '>' : '<'} (?, ?)`;
        params.push(Number(time), Number(ordinal));
      }
      const rows = db.prepare<(string | number)[], InboxOverviewItem & { ordinal: number; at: number }>(
        `SELECT i.id, i.project_id, i.source, i.sender, i.title, i.summary, i.direction,
                i.received_at, i.read_at, i.handled_at, i.ordinal, i.${column} AS at
         FROM project_inbox i JOIN projects p ON p.id = i.project_id
         WHERE p.deleted_at IS NULL ${filter}
         ORDER BY i.${column} ${direction}, i.ordinal ${direction} LIMIT ?`,
      ).all(...params, limit + 1);
      const last = rows[limit - 1];
      return {
        items: rows.slice(0, limit).map(({ at: _at, ordinal: _ordinal, ...item }) => item),
        next_cursor: rows.length > limit ? [last.at, last.ordinal, scope].join(':') : null,
      };
    },
    pendingTotal() {
      const result = db.prepare<[], { total: number }>(
        `SELECT COUNT(*) AS total FROM project_inbox i JOIN projects p ON p.id = i.project_id
         WHERE p.deleted_at IS NULL AND i.handled_at IS NULL`,
      ).get();
      if (!result) throw new Error('Cannot count pending inbox items');
      return result.total;
    },
    list({ project_id: project, item_id: itemId, cursor, status, limit = 50 }) {
      const filter = statusFilter(status);
      const page = db.prepare<[string, string | null, string | null, string | null, string, string | null, number], InboxItem>(
        `SELECT ${itemFields} FROM project_inbox WHERE project_id = ? ${filter}
        AND (? IS NULL OR id = ?) AND (? IS NULL OR ordinal < (SELECT ordinal FROM project_inbox WHERE project_id = ? AND id = ?))
        ORDER BY ordinal DESC LIMIT ?`,
      ).all(project, itemId ?? null, itemId ?? null, cursor ?? null, project, cursor ?? null, limit + 1);
      const counts = db.prepare<[string], { pending_count: number; unread_count: number }>(
        `SELECT COUNT(*) AS pending_count, COUNT(*) FILTER(WHERE read_at IS NULL) AS unread_count
           FROM project_inbox WHERE project_id = ? AND handled_at IS NULL`,
      ).get(project);
      if (!counts) throw new Error('Cannot count inbox items');
      return { ...counts, items: page.slice(0, limit), next_cursor: page.length > limit ? page[limit - 1].id : null,
        settings: settings(project) };
    },
    update({ project_id: project, item_id: id, action, conversation_id: target }) {
      const now = clock();
      if (action === 'deliver') {
        db.prepare(`UPDATE project_inbox SET conversation_id = ?, event_id = ?
          WHERE project_id = ? AND id = ? AND conversation_id IS NULL AND delivered_at IS NULL`)
          .run(target, generateRuntimeEventId(), project, id);
      } else {
        const change = action === 'handle' ? ', handled_at = @now' : action === 'reopen' ? ', handled_at = NULL' : '';
        db.prepare(`UPDATE project_inbox SET read_at = COALESCE(read_at, @now) ${change}
          WHERE project_id = @project AND id = @id`).run({ project, id, now });
      }
      const current = item(project, id);
      if (!current) throw new Error('Inbox item disappeared inside the transaction');
      return current;
    },
  };
}
