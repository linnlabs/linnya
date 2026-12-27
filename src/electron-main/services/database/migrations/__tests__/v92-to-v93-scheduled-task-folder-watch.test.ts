import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../../../database';
import { SCHEMA_VERSION } from '../index';
import { migrateV92ToV93ScheduledTaskFolderWatch } from '../v92-to-v93-scheduled-task-folder-watch';
import { createSqliteScheduledTasks } from '../../../../../app-hosts/linnya/adapters/persistence/scheduled-tasks/sqliteScheduledTasks';

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function canonicalSql(sql: string | null): string | null {
  return sql?.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\/|[\w]+|[^\s]/g)
    ?.filter(token => !token.startsWith('--') && !token.startsWith('/*'))
    .map(token => (token.startsWith("'") ? token : token.replace(/^["`\[]|["`\]]$/g, '').toLowerCase()))
    .join(' ') ?? null;
}

function readTableStructure(db: Database.Database, tableNames: readonly [string, string]) {
  const result: Record<string, unknown> = {};
  const objects = db
    .prepare<[string, string], { type: string; name: string; tbl_name: string; sql: string | null }>(
      `SELECT type, name, tbl_name, sql FROM sqlite_schema
       WHERE tbl_name IN (?, ?)
       ORDER BY type, name`,
    )
    .all(tableNames[0], tableNames[1]);
  for (const object of objects) {
    result[`${object.type}:${object.name}`] = {
      table: object.tbl_name,
      // 历史库逐步增加自定义 Agent 与目录开关，字段顺序与新建库不同。列按名称比，索引仍核对列的先后与排序。
      sql: object.name === 'scheduled_tasks' ? canonicalSql(object.sql)?.replace(/ , custom_agent_id text/u, '') : canonicalSql(object.sql),
      ...(object.type === 'table'
        ? {
            columns: db.prepare('SELECT name, type, "notnull", dflt_value, pk, hidden FROM pragma_table_xinfo(?) ORDER BY name').all(object.name),
            foreignKeys: db.prepare(`PRAGMA foreign_key_list("${object.name}")`).all(),
          }
        : {}),
      ...(object.type === 'index'
        ? { columns: db.prepare('SELECT seqno, name, desc, coll, key FROM pragma_index_xinfo(?) ORDER BY seqno').all(object.name) }
        : {}),
    };
  }
  return result;
}

const V90_SCHEDULED_TASKS_DDL = `CREATE TABLE scheduled_tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  command_json TEXT,
  agent TEXT NOT NULL CHECK(agent IN ('default', 'research')),
  model_config_id TEXT,
  schedule_kind TEXT NOT NULL,
  cron_expr TEXT,
  one_shot_at TEXT,
  schedule_json TEXT NOT NULL,
  missed_policy TEXT NOT NULL CHECK(missed_policy IN ('run_latest', 'skip')),
  permission_level TEXT NOT NULL CHECK(permission_level IN ('read_only', 'standard', 'full_access')),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  paused_reason TEXT CHECK(paused_reason IN ('user', 'failures', 'unviewed', 'one_shot_done')),
  awaiting_user_enable INTEGER NOT NULL DEFAULT 0 CHECK(awaiting_user_enable IN (0, 1)),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_viewed_at INTEGER,
  unviewed_since_at INTEGER NOT NULL,
  checked_through_at INTEGER NOT NULL,
  checked_timezone TEXT,
  checked_timezone_offset INTEGER,
  latest_checked_at INTEGER NOT NULL DEFAULT 0,
  schedule_generation INTEGER NOT NULL DEFAULT 0,
  created_by_kind TEXT NOT NULL CHECK(created_by_kind IN ('user', 'agent')),
  created_conversation_id TEXT,
  created_run_id TEXT,
  updated_run_id TEXT,
  changes_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER
)`;

const V90_SCHEDULED_TASK_RUNS_DDL = `CREATE TABLE scheduled_task_runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES scheduled_tasks(id) ON DELETE CASCADE,
  planned_at INTEGER NOT NULL,
  planned_local TEXT,
  time_zone TEXT,
  trigger TEXT NOT NULL CHECK(trigger IN ('schedule', 'catch_up', 'manual')),
  status TEXT NOT NULL CHECK(status IN ('queued', 'admitted', 'completed', 'failed', 'skipped', 'interrupted', 'superseded')),
  reason TEXT,
  command_result_json TEXT,
  deliveries_json TEXT,
  skipped_count INTEGER NOT NULL DEFAULT 1,
  conversation_id TEXT REFERENCES conversations(conversation_id) ON DELETE SET NULL,
  run_id TEXT,
  permission_level TEXT NOT NULL CHECK(permission_level IN ('read_only', 'standard', 'full_access')),
  permission_raised_from TEXT,
  model_config_id TEXT,
  schedule_generation INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  unread_since_at INTEGER,
  viewed_at INTEGER,
  approval_notified_at INTEGER,
  approval_pending INTEGER NOT NULL DEFAULT 0,
  UNIQUE(task_id, planned_at)
)`;

describe('v92→v93 scheduled task folder watch migration', () => {
  it.each([90, 91, 92])('upgrades v%i while preserving task settings, history, deliveries and indexes', version => {
    const dir = mkdtempSync(join(tmpdir(), 'linnya-v90-watch-'));
    tempDirs.push(dir);
    const oldPath = join(dir, 'v90.sqlite');
    const freshPath = join(dir, 'fresh.sqlite');

    const fresh = new DatabaseService(freshPath);
    const seed = new DatabaseService(oldPath);
    try {
      fresh.initialize();
      seed.initialize();
      const db = seed.getDb();

      // 构造真实的 v90 表结构（无 watch_folder 列，运行表 CHECK 不含 folder_change）并写入存量历史与回执。
      db.exec(`
        INSERT INTO projects (id, name, description, created_at, updated_at)
        VALUES ('proj-1', '测试项目', '', 1000, 1000);
        INSERT INTO conversations (conversation_id, project_id, title, created_at, last_event_at)
        VALUES ('conv-1', 'proj-1', '定时汇报', 1000, 2000);
        DROP TABLE scheduled_task_runs;
        DROP TABLE scheduled_tasks;
        ${V90_SCHEDULED_TASKS_DDL};
        CREATE INDEX idx_scheduled_tasks_project ON scheduled_tasks(project_id, deleted_at);
        ${V90_SCHEDULED_TASK_RUNS_DDL};
        CREATE UNIQUE INDEX idx_scheduled_task_runs_local
          ON scheduled_task_runs(task_id, planned_local) WHERE planned_local IS NOT NULL;
        CREATE UNIQUE INDEX idx_scheduled_task_runs_conversation
          ON scheduled_task_runs(conversation_id) WHERE conversation_id IS NOT NULL;
        CREATE INDEX idx_scheduled_task_runs_unread
          ON scheduled_task_runs(task_id, ended_at)
          WHERE status = 'completed' AND conversation_id IS NOT NULL AND viewed_at IS NULL;
        CREATE INDEX idx_scheduled_task_runs_pending
          ON scheduled_task_runs(status, planned_at) WHERE status IN ('queued', 'admitted');
      `);

      const commandJson = JSON.stringify({
        program: 'node',
        entry: '../scripts/sync.mjs',
        cwd: '/tmp/proj/inbox',
        args: ['--batch'],
        timeout_seconds: 60,
      });
      const scheduleJson = JSON.stringify({ kind: 'cron', expression: '*/5 * * * *' });
      const deliveriesJson = JSON.stringify([
        {
          pluginId: 'example',
          targetId: 't1',
          ruleId: 'r1',
          batchId: 'b1',
          result: {
            status: 'committed',
            committedAt: 3000,
            replayed: false,
            sourceId: 's1',
            ruleName: '导入',
            createdCount: 2,
            changedCount: 1,
            unchangedCount: 0,
          },
        },
      ]);
      const commandResultJson = JSON.stringify({ kind: 'exited', exit_code: 0 });

      db.prepare(`
        INSERT INTO scheduled_tasks (
          id, project_id, name, prompt, command_json, agent, model_config_id,
          schedule_kind, cron_expr, one_shot_at, schedule_json, missed_policy,
          permission_level, enabled, paused_reason, awaiting_user_enable,
          consecutive_failures, last_viewed_at, unviewed_since_at,
          checked_through_at, checked_timezone, checked_timezone_offset, latest_checked_at,
          schedule_generation, created_by_kind, created_conversation_id, created_run_id,
          updated_run_id, changes_json, created_at, updated_at, revision, deleted_at
        ) VALUES (
          'task-cmd', 'proj-1', '目录脚本', '', ?, 'default', NULL,
          'cron', '*/5 * * * *', NULL, ?, 'run_latest',
          'standard', 1, NULL, 0,
          0, NULL, 1000,
          2000, 'UTC', 0, 2000,
          0, 'user', NULL, NULL,
          NULL, '[]', 1000, 2000, 2, NULL
        )
      `).run(commandJson, scheduleJson);

      db.prepare(`
        INSERT INTO scheduled_task_runs (
          rowid, id, task_id, planned_at, planned_local, time_zone, trigger, status, reason,
          command_result_json, deliveries_json, skipped_count, conversation_id, run_id,
          permission_level, permission_raised_from, model_config_id, schedule_generation,
          started_at, ended_at, unread_since_at, viewed_at, approval_notified_at, approval_pending
        ) VALUES (
          19, 'run-1', 'task-cmd', 300000, '2026-11-01T00:05', 'UTC', 'schedule', 'completed', NULL,
          ?, ?, 1, 'conv-1', 'r-1',
          'standard', 'read_only', NULL, 0,
          300100, 300500, 300500, NULL, NULL, 0
        )
      `).run(commandResultJson, deliveriesJson);

      // v90 表在升级前必须拒绝 folder_change。
      expect(() =>
        db.prepare(`
          INSERT INTO scheduled_task_runs (
            id, task_id, planned_at, trigger, status, skipped_count,
            permission_level, schedule_generation, approval_pending
          ) VALUES ('bad', 'task-cmd', 300001, 'folder_change', 'queued', 1, 'standard', 0, 0)
        `).run(),
      ).toThrow(/CHECK/u);

      if (version === 91) {
        // 已启用监听的实验库没有决策表。打开时先由当前 provider 创建空表，再执行后续迁移。
        db.exec('DROP TABLE conversation_decisions');
        migrateV92ToV93ScheduledTaskFolderWatch(db);
        db.exec("UPDATE scheduled_tasks SET watch_folder = 1 WHERE id = 'task-cmd'");
      }
      if (version === 92) {
        // 另一侧开发库已经有自定义 Agent，但运行来源仍限制为旧枚举。
        db.exec('ALTER TABLE scheduled_tasks ADD COLUMN custom_agent_id TEXT');
      }
      db.pragma(`user_version = ${version}`);
      seed.close();

      const upgraded = new DatabaseService(oldPath);
      try {
        upgraded.initialize();
        const udb = upgraded.getDb();
        expect(udb.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION);
        expect(udb.pragma('foreign_key_check')).toEqual([]);
        expect(udb.pragma('integrity_check', { simple: true })).toBe('ok');
        expect(
          udb.prepare("SELECT name FROM sqlite_master WHERE name = 'scheduled_task_runs_v92'").get(),
        ).toBeUndefined();

        const tables = ['scheduled_tasks', 'scheduled_task_runs'] as const;
        expect(readTableStructure(udb, tables)).toEqual(readTableStructure(fresh.getDb(), tables));
        expect(udb.prepare('SELECT external_sender, answer_read_at FROM conversation_decisions').all()).toEqual([]);
        expect(udb.prepare('SELECT custom_agent_id FROM scheduled_tasks WHERE id = ?').get('task-cmd'))
          .toEqual({ custom_agent_id: null });

        // 验证原任务、历史行、rowid 与独立回执全部原样保留。
        const store = createSqliteScheduledTasks(udb);
        const task = store.read('task-cmd');
        expect(task).toMatchObject({
          id: 'task-cmd',
          name: '目录脚本',
          watch_folder: version === 91,
          revision: 2,
          enabled: true,
        });
        expect(udb.prepare('SELECT rowid, id FROM scheduled_task_runs WHERE id = ?').get('run-1')).toEqual({
          rowid: 19,
          id: 'run-1',
        });
        const [preservedRun] = store.readRuns('task-cmd', 5);
        expect(preservedRun).toMatchObject({
          id: 'run-1',
          trigger: 'schedule',
          status: 'completed',
          conversation_id: 'conv-1',
          permission_raised_from: 'read_only',
          command_result: { kind: 'exited', exit_code: 0 },
          deliveries: [{ pluginId: 'example', targetId: 't1', batchId: 'b1', result: { status: 'committed', createdCount: 2 } }],
        });

        // 升级后可写入 watch_folder=true 与 trigger='folder_change'。
        if (!task) throw new Error('Expected migrated task');
        store.write({ ...task, watch_folder: true, revision: 3 });
        expect(store.read('task-cmd')?.watch_folder).toBe(true);
        expect(
          store.writeRun({
            id: 'run-watch',
            task_id: 'task-cmd',
            planned_at: 300_001,
            planned_local: null,
            time_zone: 'UTC',
            trigger: 'folder_change',
            status: 'completed',
            reason: null,
            skipped_count: 1,
            conversation_id: null,
            run_id: null,
            permission_level: 'standard',
            permission_raised_from: null,
            model_config_id: null,
            schedule_generation: 0,
            started_at: 300_010,
            ended_at: 300_050,
            unread_since_at: null,
            viewed_at: null,
            approval_notified_at: null,
            approval_pending: 0,
            command_result: { kind: 'exited', exit_code: 0 },
          }),
        ).toBe(true);
        expect(store.lastFolderRunAt('task-cmd')).toBe(300_010);

        // 再次打开幂等。
        upgraded.close();
        upgraded.initialize();
        expect(readTableStructure(upgraded.getDb(), tables)).toEqual(readTableStructure(fresh.getDb(), tables));
      } finally {
        upgraded.close();
      }
    } finally {
      fresh.close();
      seed.close();
    }
  });

  it('rolls back cleanly when a conflicting temp table aborts the migration transaction', () => {
    const db = new Database(':memory:');
    try {
      db.exec(`
        CREATE TABLE projects (id TEXT PRIMARY KEY);
        CREATE TABLE conversations (conversation_id TEXT PRIMARY KEY);
        INSERT INTO projects VALUES ('p1');
        ${V90_SCHEDULED_TASKS_DDL};
        ${V90_SCHEDULED_TASK_RUNS_DDL};
        CREATE TABLE scheduled_task_runs_v92 (id TEXT PRIMARY KEY);
      `);
      db.pragma('user_version = 92');
      expect(() => {
        db.transaction(() => {
          migrateV92ToV93ScheduledTaskFolderWatch(db);
          db.pragma('user_version = 93');
        })();
      }).toThrow();
      expect(db.pragma('user_version', { simple: true })).toBe(92);
      const cols = db.prepare<[], { name: string }>('PRAGMA table_info(scheduled_tasks)').all().map(c => c.name);
      expect(cols).not.toContain('watch_folder');
    } finally {
      db.close();
    }
  });
});
