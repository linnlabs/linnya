import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { InboxOverviewPageSchema, InboxPageSchema, type InboxSignal } from '@app/schemas/inbox';
import { createProjectInbox, type ProjectInbox } from '..';
import { inboxSchema } from '../../../adapters/persistence/inbox/schema';
import { createSqliteInbox } from '../../../adapters/persistence/inbox/sqliteInbox';
import { pendingInboxNotifications } from '../../../adapters/persistence/inbox/notifications';

let db: Database.Database;
let inbox: ProjectInbox;
const signals: InboxSignal[] = [];
const message = { source: 'mail', account: 'research', external_id: 'first', title: '报价', summary: '不要把这句话放进系统提示', notify: true };
beforeEach(() => {
  db = new Database(':memory:');
  db.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY, deleted_at INTEGER);
    CREATE TABLE conversations (conversation_id TEXT PRIMARY KEY, project_id TEXT);
    INSERT INTO projects VALUES ('a', NULL), ('b', NULL);
    INSERT INTO conversations VALUES ('chat', 'a'), ('other', 'b');`);
  for (const statement of inboxSchema.getSchema()) db.exec(statement);
  signals.length = 0;
  inbox = createProjectInbox(createSqliteInbox(db, () => 1000), signal => signals.push(signal));
});
afterEach(() => db.close());

it('同主题逐条确认，原标识重试不覆盖处理结果，账号和项目各自去重', () => {
  const entries = [message, { ...message, url: 'file:///secret' }, { ...message, external_id: 'second' }, message];
  const batch = inbox.receive('a', { entries });
  const page = InboxPageSchema.parse(inbox.list({ project_id: 'a', limit: 1 }));
  const next = inbox.list({ project_id: 'a', cursor: page.next_cursor ?? undefined });
  const first = next.items[0];
  expect(batch.results).toEqual([{ status: 'created', id: first.id }, { status: 'rejected', field: 'url' },
    { status: 'created', id: page.items[0].id }, { status: 'duplicate', id: first.id }]);
  expect(signals).toEqual([{ project_id: 'a', notice: { project_id: 'a', count: 2, item_id: null } }]);
  const target = { project_id: 'a', item_id: first.id };
  inbox.update({ ...target, action: 'read' });
  expect(inbox.list(target)).toMatchObject({ unread_count: 1, pending_count: 2 });
  inbox.update({ ...target, action: 'handle' });
  signals.length = 0;
  inbox.receive('a', { entries });
  expect(signals).toEqual([]);
  expect(inbox.list(target)).toMatchObject({ unread_count: 1, pending_count: 1 });
  expect(inbox.list({ ...target, project_id: 'b' }).items).toEqual([]);
  expect(inbox.receive('b', { entries: [message] }).results[0].status).toBe('created');
  expect(inbox.receive('a', { entries: [{ ...message, account: 'support' }] }).results[0].status).toBe('created');
  inbox.update({ ...target, action: 'reopen' });
  expect(inbox.list(target).pending_count).toBe(3);
});

it('静音只影响提醒，对话只收到本项目引用，关联删除后不猜替代会话', () => {
  expect(() => inbox.configure({ project_id: 'a', conversation_id: 'other' })).toThrow('conversation_unavailable');
  inbox.configure({ project_id: 'a', muted: true, conversation_id: 'chat' });
  inbox.receive('a', { entries: [message] });
  const item = inbox.list({ project_id: 'a' }).items[0];
  expect(signals.every(event => !event.notice)).toBe(true);
  const pending = pendingInboxNotifications(db, 'chat');
  expect(pending).toHaveLength(1);
  expect(pending[0].content).toContain(item.id);
  expect(JSON.stringify(pending)).not.toContain(message.summary);
  expect(pendingInboxNotifications(db, 'other')).toEqual([]);
  db.exec("DELETE FROM conversations WHERE conversation_id = 'chat'");
  expect(inbox.list({ project_id: 'a' }).settings.conversation_id).toBeNull();
  expect(inbox.list({ project_id: 'a' }).items[0].delivery).toBe('none');
  expect(() => inbox.update({ project_id: 'b', item_id: item.id, action: 'handle' })).toThrow('item_unavailable');
});

it('无目标只保留，手工送达可重试，事务失败不会发布假提醒', () => {
  inbox.receive('a', { entries: [message] });
  const item = inbox.list({ project_id: 'a' }).items[0];
  expect(pendingInboxNotifications(db, 'chat')).toEqual([]);
  const request = { project_id: 'a', item_id: item.id, action: 'deliver', conversation_id: 'chat' } as const;
  inbox.update(request);
  inbox.update(request);
  expect(pendingInboxNotifications(db, 'chat')).toHaveLength(1);
  signals.length = 0;
  db.exec(`CREATE TRIGGER stop_insert BEFORE INSERT ON project_inbox WHEN NEW.external_id = 'third'
    BEGIN SELECT RAISE(ABORT, 'disk failure'); END`);
  expect(() => inbox.receive('a', { entries: ['second', 'third'].map(external_id => ({ ...message, external_id })) })).toThrow('disk failure');
  expect(inbox.list({ project_id: 'a' }).items).toHaveLength(1);
  expect(signals).toEqual([]);
});

it('总览跨项目稳定翻页；处理仍受原项目限制，项目删除后列表和计数同步移除', () => {
  inbox.receive('a', { entries: [message] });
  inbox.receive('b', { entries: [message] });
  inbox.receive('a', { entries: [{ ...message, external_id: 'third' }] });
  const first = InboxOverviewPageSchema.parse(inbox.overview({ status: 'pending', limit: 2 }));
  expect(first.items.map(row => row.project_id)).toEqual(['a', 'b']);
  const fromB = first.items[1];
  if (!first.next_cursor) throw Error('missing next page');
  inbox.receive('b', { entries: [{ ...message, external_id: 'fourth' }] });
  expect(inbox.overview({ status: 'pending', cursor: first.next_cursor }).items.map(row => row.project_id)).toEqual(['a']);
  expect(createSqliteInbox(db).pendingTotal()).toBe(4);
  expect(() => inbox.update({ project_id: 'a', item_id: fromB.id, action: 'handle' })).toThrow('item_unavailable');
  inbox.update({ project_id: 'b', item_id: fromB.id, action: 'read' });
  expect(createSqliteInbox(db).pendingTotal()).toBe(4);
  inbox.update({ project_id: 'b', item_id: fromB.id, action: 'handle' });
  expect(inbox.overview({ status: 'handled', project_id: 'b' }).items.map(row => row.id)).toEqual([fromB.id]);
  expect(inbox.list({ project_id: 'b' }).pending_count).toBe(1);
  expect(createSqliteInbox(db).pendingTotal()).toBe(3);
  db.prepare("UPDATE projects SET deleted_at = 1001 WHERE id = 'b'").run();
  expect(inbox.overview({ status: 'all' }).items.map(row => row.project_id)).toEqual(['a', 'a']);
  expect(createSqliteInbox(db).pendingTotal()).toBe(2);
  expect(() => inbox.overview({ project_id: 'b' })).toThrow('project_unavailable');
});

it('清除上一页末项的项目后仍能翻页，切换筛选不能误用旧游标', () => {
  inbox.receive('a', { entries: [message] });
  inbox.receive('b', { entries: [message] });
  const { next_cursor } = inbox.overview({ limit: 1, status: 'pending' });
  if (!next_cursor) throw Error('missing next page');
  db.prepare("DELETE FROM projects WHERE id = 'b'").run();
  expect(inbox.overview({ cursor: next_cursor, status: 'pending' }).items.map(row => row.project_id)).toEqual(['a']);
  expect(() => inbox.overview({ cursor: next_cursor, status: 'handled' })).toThrow('invalid_cursor');
});
