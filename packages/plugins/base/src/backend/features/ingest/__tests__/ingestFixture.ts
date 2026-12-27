import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { ConversationExternalSender } from '@app/schemas';
import { createSemanticRecordTestRuntime } from '@linnya/plugin-host-contract/backend/semanticRecordTestRuntime';
import * as conversations from '@plugin/backend/conversationProjection';
import * as pluginRuntime from '@plugin/backend/pluginRuntime';
import * as semanticFields from '@plugin/backend/semanticFields';
import type { SemanticRecordCaller, SemanticRecordPort } from '@plugin/backend/semanticRecords';
import * as semanticTags from '@plugin/backend/semanticTags';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import * as workspaceRuntime from '@plugin/backend/workspaceRuntime';
import { expect, vi } from 'vitest';
import { z } from 'zod';
import type { OpenBaseRecords } from '../../../adapters/baseHost';
import { createBaseBackendPlugin } from '../../../index';
import { readLayout } from '../../baseDocument/content';
import { createBaseRows } from '../../rowWindow/runtime';

function toSqlParams(params: readonly unknown[]): SQLInputValue[] {
  return params.map(param => {
    if (
      param === null ||
      typeof param === 'string' ||
      typeof param === 'number' ||
      typeof param === 'bigint' ||
      param instanceof Uint8Array
    )
      return param;
    throw new TypeError(`不支持的 SQLite 参数类型：${typeof param}`);
  });
}

/** 真实 SQLite 适配：保留外键级联、BEGIN IMMEDIATE 与嵌套 SAVEPOINT 回滚语义。 */
function openTestSqlite(): { db: PluginSqliteDatabasePort; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  let depth = 0;
  let savepointSeq = 0;
  const db: PluginSqliteDatabasePort = {
    exec(sql: string) {
      raw.exec(sql);
    },
    prepare(sql: string) {
      const stmt = raw.prepare(sql);
      return {
        get(...params: readonly unknown[]) {
          return stmt.get(...toSqlParams(params));
        },
        all(...params: readonly unknown[]) {
          return stmt.all(...toSqlParams(params));
        },
        run(...params: readonly unknown[]) {
          return stmt.run(...toSqlParams(params));
        },
      };
    },
    transaction<T>(fn: () => T) {
      const runInTx = (mode: 'IMMEDIATE' | 'DEFERRED'): T => {
        if (depth === 0) {
          raw.exec(`BEGIN ${mode}`);
          depth = 1;
          try {
            const value = fn();
            raw.exec('COMMIT');
            return value;
          } catch (error) {
            raw.exec('ROLLBACK');
            throw error;
          } finally {
            depth = 0;
          }
        }
        const name = `sp_${++savepointSeq}`;
        raw.exec(`SAVEPOINT ${name}`);
        depth++;
        try {
          const value = fn();
          raw.exec(`RELEASE SAVEPOINT ${name}`);
          return value;
        } catch (error) {
          raw.exec(`ROLLBACK TO SAVEPOINT ${name}`);
          raw.exec(`RELEASE SAVEPOINT ${name}`);
          throw error;
        } finally {
          depth--;
        }
      };
      return {
        immediate: () => runInTx('IMMEDIATE'),
        deferred: () => runInTx('DEFERRED'),
      };
    },
  };
  return { db, raw };
}

interface CliCallOptions {
  readonly input?: unknown;
  readonly expectedExitCode?: number;
  readonly conversationId?: string;
  readonly agentRunId?: string;
  readonly externalSender?: ConversationExternalSender;
  readonly expectedInternalAccess?: 'none' | 'required' | 'write';
}

export async function createIngestFixture(options?: { withTasks?: boolean }) {
  const { db, raw } = openTestSqlite();
  db.exec(`CREATE TABLE workspace_nodes (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    deleted_at INTEGER,
    updated_at INTEGER NOT NULL
  )`);

  vi.spyOn(conversations, 'readProjectConversationTitles').mockReturnValue(
    new Map([['conv_claimer', '领取任务的对话']])
  );
  vi.spyOn(pluginRuntime, 'assertPluginRuntimeEnabled').mockImplementation(() => {});
  vi.spyOn(pluginRuntime, 'isPluginRuntimeEnabled').mockReturnValue(true);
  vi.spyOn(workspaceRuntime, 'publishWorkspaceDocumentUpdated').mockImplementation(() => {});
  vi.spyOn(workspaceRuntime, 'saveWorkspaceNodeTextSnapshot').mockImplementation(() => {});

  const projectId = 'proj_ingest';
  const tableId = 'tbl_orders';
  const tagId = 'tag_orders';
  let currentCaller: SemanticRecordCaller = {
    kind: 'run',
    conversationId: 'conv_a',
    agentId: 'agent_sync',
    runId: 'run_1',
  };

  const records = createSemanticRecordTestRuntime({
    projectId,
    documents: [
      {
        id: tableId,
        name: '订单台账.base',
        revision: 1,
        inTrash: false,
        container: true,
        ownsRecordTag: true,
      },
    ],
    tags: [{ id: tagId, containerIds: [tableId] }],
    caller: () => currentCaller,
  });

  const fieldsPort = records.fields(tagId);
  const codeField = fieldsPort.create({ name: '订单号', valueType: 'text' });
  const priceField = fieldsPort.create({ name: '金额', valueType: 'number' });
  const noteField = fieldsPort.create({ name: '备注', valueType: 'text' });
  const activeField = fieldsPort.create({ name: '启用', valueType: 'checkbox' });
  const extraField = fieldsPort.create({ name: '仓库状态', valueType: 'text' });
  const manualField = fieldsPort.create({ name: '人工批注', valueType: 'text' });

  const statusField = options?.withTasks
    ? fieldsPort.create({
        name: '任务状态',
        valueType: 'select',
        options: [
          { name: '待办', category: 'todo' },
          { name: '进行中', category: 'doing' },
          { name: '待审核', category: 'review' },
          { name: '已完成', category: 'done' },
        ],
      })
    : undefined;
  const acceptanceField = options?.withTasks
    ? fieldsPort.create({
        name: '验收',
        valueType: 'select',
        options: [{ name: '通过' }, { name: '未通过' }],
      })
    : undefined;

  vi.spyOn(semanticFields, 'createSemanticFieldPort').mockImplementation((_db, _proj, tid) =>
    records.fields(tid)
  );
  vi.spyOn(semanticTags, 'readSemanticTagNames').mockImplementation((_db, ids) => {
    const map = new Map<string, { id: string; name: string }>();
    for (const id of ids ?? [tagId]) {
      if (id === tagId) map.set(tagId, { id: tagId, name: '订单台账' });
    }
    return map;
  });
  const uniqueFields = new Set<string>();
  vi.spyOn(semanticFields, 'createRecordUniquePort').mockImplementation(() => ({
    list: () => [...uniqueFields],
    set: (_tid, fieldId, rule) => {
      const had = uniqueFields.has(fieldId);
      if (rule) uniqueFields.add(fieldId);
      else uniqueFields.delete(fieldId);
      return had !== Boolean(rule);
    },
    lookup: (fieldId, values) => {
      const rows = records.readWindow({
        query: { containerId: tableId, sort: { kind: 'manual' } },
        fieldIds: [fieldId],
        limit: 1000,
      });
      const owners = new Map<string, { id: string; revision: number }>();
      if (rows.kind === 'page') {
        for (const row of rows.rows) {
          const val = row.values[fieldId];
          if (typeof val === 'string' && val.trim())
            owners.set(val.trim(), { id: row.id, revision: row.revision });
          if (typeof val === 'number')
            owners.set(String(val), { id: row.id, revision: row.revision });
        }
      }
      return values.map(v => {
        if (typeof v === 'string') {
          const trimmed = v.trim();
          return trimmed ? { key: trimmed, owner: owners.get(trimmed) ?? null } : null;
        }
        if (typeof v === 'number') {
          const key = String(v);
          return { key, owner: owners.get(key) ?? null };
        }
        return null;
      });
    },
  }));

  const open: OpenBaseRecords = () => ({
    records,
    agentName: () => null,
  });
  const plugin = createBaseBackendPlugin(open);
  for (const migration of plugin.pluginMigrations ?? []) {
    migration.up(db);
  }

  const now = Date.now();
  db.prepare(
    'INSERT INTO workspace_nodes (id, project_id, name, type, deleted_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?)'
  ).run(tableId, projectId, '订单台账.base', 'base', now);

  const columns = [
    { columnId: codeField.id, tagId, type: 'text' as const, label: codeField.name },
    { columnId: priceField.id, tagId, type: 'number' as const, label: priceField.name },
    { columnId: noteField.id, tagId, type: 'text' as const, label: noteField.name },
    { columnId: activeField.id, tagId, type: 'checkbox' as const, label: activeField.name },
    { columnId: extraField.id, tagId, type: 'text' as const, label: extraField.name },
    { columnId: manualField.id, tagId, type: 'text' as const, label: manualField.name },
    ...(statusField
      ? [
          {
            columnId: statusField.id,
            tagId,
            type: 'status' as const,
            label: statusField.name,
            taskRole: 'status' as const,
          },
        ]
      : []),
    ...(acceptanceField
      ? [
          {
            columnId: acceptanceField.id,
            tagId,
            type: 'select' as const,
            label: acceptanceField.name,
            taskRole: 'acceptance' as const,
            acceptance: {
              passedId: acceptanceField.options[0].id,
              rejectedId: acceptanceField.options[1].id,
            },
          },
        ]
      : []),
  ];

  db.prepare('INSERT INTO base_documents (node_id, content_json) VALUES (?, ?)').run(
    tableId,
    JSON.stringify({
      tableTagId: tagId,
      formatVersion: 2,
      revision: 1,
      columns,
      views: [
        {
          id: 'default',
          name: '表格',
          type: 'grid',
          visibleColumns: columns.map(c => ({ columnId: c.columnId })),
          filter: { kind: 'all', terms: [] },
          order: { hasSort: false, sorts: [] },
          group: null,
          rowHeight: 36,
        },
      ],
    })
  );

  const rowsFor = createBaseRows(open);
  const workDir = await mkdtemp(join(tmpdir(), 'linnya-base-ingest-test-'));
  const filePath = join(workDir, 'payload.json');
  const locator = 'conversation:/payload.json';
  const pluginCli = plugin.pluginCli;
  if (!pluginCli) throw new Error('base 插件应注册 CLI 入口');
  const cliPort = pluginCli;

  async function cli(argv: readonly string[], callOptions: CliCallOptions = {}): Promise<unknown> {
    const expectedExitCode = callOptions.expectedExitCode ?? 0;
    const convId = callOptions.conversationId ?? 'conv_a';
    const runId = callOptions.agentRunId ?? 'run_1';
    currentCaller = {
      kind: 'run',
      conversationId: convId,
      agentId: 'agent_sync',
      runId,
    };
    if (callOptions.input !== undefined) {
      await writeFile(filePath, JSON.stringify(callOptions.input), 'utf8');
    }
    const prepared = cliPort.prepare({
      argv,
      invocationId: 'inv_test',
      conversationRoot: workDir,
    });
    const output =
      prepared.status === 'completed'
        ? prepared.result
        : await (async () => {
            if (callOptions.expectedInternalAccess !== undefined) {
              expect(prepared.plan.access.internalDataAccess).toBe(
                callOptions.expectedInternalAccess
              );
            }
            return prepared.plan.execute({
              hostContext: { databaseService: { getDb: () => db } },
              projectId,
              conversationId: convId,
              agentRunId: runId,
              externalSender: callOptions.externalSender,
              stageConversationFile: async () => ({
                file: {
                  path: filePath,
                  name: 'payload.json',
                  size: 0,
                },
                acceptFile: () => {},
              }),
              signal: new AbortController().signal,
            });
          })();
    expect(output.exitCode, output.stderr || output.stdout).toBe(expectedExitCode);
    if (argv.includes('--help') && expectedExitCode === 0) return output.stdout;
    const parsed: unknown = JSON.parse(output.stdout);
    if (expectedExitCode === 0) {
      return z.object({ ok: z.literal(true), result: z.unknown() }).parse(parsed).result;
    }
    return parsed;
  }

  function asUser<T>(fn: () => T): T {
    const previous = currentCaller;
    currentCaller = { kind: 'user', conversationId: null, agentId: null, runId: null };
    try {
      return fn();
    } finally {
      currentCaller = previous;
    }
  }

  async function asUserAsync<T>(fn: () => Promise<T>): Promise<T> {
    const previous = currentCaller;
    currentCaller = { kind: 'user', conversationId: null, agentId: null, runId: null };
    try {
      return await fn();
    } finally {
      currentCaller = previous;
    }
  }

  function readAllRows() {
    const page = records.readWindow({
      query: { containerId: tableId, sort: { kind: 'manual' } },
      fieldIds: readLayout(db, tableId).columns.map(c => c.columnId),
      limit: 500,
    });
    assert(page.kind === 'page');
    return page.rows;
  }

  const recordPort: SemanticRecordPort = records;
  return {
    db,
    raw,
    projectId,
    tableId,
    tagId,
    records: recordPort,
    plugin,
    rowsFor,
    locator,
    fields: {
      code: codeField,
      price: priceField,
      note: noteField,
      active: activeField,
      extra: extraField,
      manual: manualField,
      status: statusField,
      acceptance: acceptanceField,
    },
    cli,
    asUser,
    asUserAsync,
    readAllRows,
    setCaller(caller: SemanticRecordCaller) {
      currentCaller = caller;
    },
    async close() {
      raw.close();
      await rm(workDir, { recursive: true, force: true });
    },
  };
}
