import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { baseWorkspace } from './fixtures/baseProject';
import { attachProjectCli } from './fixtures/baseCli';

async function setup(path?: string) {
  const w = await baseWorkspace(path);
  const { db, projectId, tableId: containerId } = w;
  const layout = () => readLayout(db, containerId);
  const target = () => ({ containerId, expectedLayoutRevision: layout().revision });
  const viewId = 'main';
  editLayout(db, projectId, containerId, 0, {
    kind: 'add',
    view: {
      id: viewId,
      name: '明细',
      type: 'grid',
      rowHeight: 36,
      visibleColumns: [],
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      group: null,
    },
  });
  const field = changeColumn(db, projectId, {
    ...target(),
    kind: 'create',
    viewId,
    type: 'number',
    name: '数量',
  });
  assert(field.ok);
  const columnId = field.result.columnId;
  const records = createSemanticRecordPort(w.hookDb, projectId);
  const duplicate = () =>
    changeColumn(db, projectId, { ...target(), kind: 'duplicate', columnId, viewId });
  return { ...w, viewId, columnId, layout, target, records, duplicate };
}

it('经 CLI 复制生成列、格式及列宽，重新归因；同名失败与整列撤回均保持原值', async () => {
  const p = await attachProjectCli(await setup());
  try {
    const { db, projectId, tableId, viewId, records } = p;
    // 依据列只能是文字类列，数字列建生成列会被拒绝。
    const spec = changeColumn(db, projectId, {
      ...p.target(),
      kind: 'create',
      viewId,
      type: 'text',
      name: '规格',
    });
    assert(spec.ok);
    const settings = {
      kind: 'text',
      template: '规格 {{1}}',
      inputColumnIds: [spec.result.columnId],
    } as const;
    const field = changeColumn(db, projectId, {
      ...p.target(),
      kind: 'create',
      viewId,
      type: 'text',
      name: '摘要',
      generation: settings,
    });
    assert(field.ok);
    const source = field.result.columnId;
    const format = changeColumn(db, projectId, {
      ...p.target(),
      kind: 'format',
      columnId: source,
      settings: { multiline: true },
    });
    assert(format.ok);
    editLayout(db, projectId, tableId, p.layout().revision, {
      kind: 'update',
      id: viewId,
      patch: { visibleColumns: [{ columnId: source, width: 234 }, { columnId: p.columnId }] },
    });
    editLayout(db, projectId, tableId, p.layout().revision, {
      kind: 'duplicate',
      id: viewId,
      newId: 'second',
      name: '台账',
    });
    const generated = {
      kind: 'generation',
      batchId: 'batch',
      settingsRevision: 1,
      inputRevision: 1,
      modelId: 'fixture',
    } as const;
    const row = records.write({
      kind: 'create',
      containerId: tableId,
      positionKey: 'a0',
      expectedRevision: 0,
      cells: { [source]: { value: '三件', source: generated } },
    });
    assert(row.kind === 'written');
    const rowId = row.receipt.id;
    const before = p.layout();
    const command = () => [
      'structure',
      'column-duplicate',
      tableId,
      source,
      String(p.layout().revision),
      viewId,
    ];
    const run = {
      kind: 'run',
      runId: 'copy-run',
      rootRunId: 'copy-run',
      parentRunId: null,
      conversationId: 'base-test',
      toolCallId: 'call',
    } as const;
    const copy = z
      .object({ columnId: z.string(), changeId: z.string() })
      .parse(await p.command(command(), undefined, 0, false, run));
    expect(p.layout().columns.find(c => c.columnId === copy.columnId)).toMatchObject({
      label: '摘要 副本',
      type: 'text',
      settings: { multiline: true },
      generation: { settings },
    });
    expect(p.layout().views.map(v => v.visibleColumns)).toEqual([
      [
        { columnId: source, width: 234 },
        { columnId: copy.columnId, width: 234 },
        { columnId: p.columnId },
      ],
      [
        { columnId: source, width: 234 },
        { columnId: p.columnId },
        { columnId: copy.columnId, width: 234 },
      ],
    ]);
    expect(records.read(rowId)).toMatchObject({
      revision: 2,
      values: { [source]: '三件', [copy.columnId]: '三件' },
    });
    expect(records.readCellSource(rowId, copy.columnId)).toMatchObject({
      kind: 'run',
      runId: 'copy-run',
      toolCallId: 'call',
      writtenAt: expect.any(Number),
    });
    expect(records.readCellSource(rowId, source)).toMatchObject(generated);
    const rev = p.layout().revision;
    expect(await p.command([...command(), '--allow-similar'], undefined, 1)).toMatchObject({
      code: 'name_conflict',
    });
    expect(p.layout().revision).toBe(rev);
    await p.command(['structure', 'column-undo', tableId, String(rev), copy.changeId]);
    expect(p.layout()).toEqual({ ...before, revision: rev + 1 });
    expect(records.read(rowId)?.values).toEqual({ [source]: '三件' });
    expect(records.readCellSource(rowId, copy.columnId)).toBeNull();
  } finally {
    await p.close();
  }
});

it('写入后段失败时，副本定义、值、行版本和撤回凭据一起回滚', async () => {
  const p = await setup();
  try {
    const rows = ['a0', 'a1'].map(positionKey => {
      const result = p.records.write({
        kind: 'create',
        containerId: p.tableId,
        positionKey,
        expectedRevision: 0,
        cells: { [p.columnId]: { value: 3 } },
      });
      assert(result.kind === 'written');
      return result.receipt.id;
    });
    p.db
      .exec(`CREATE TEMP TRIGGER refuse_second AFTER INSERT ON action_ledger_record_entries WHEN new.action='set_props' AND
      (SELECT count(*) FROM action_ledger_record_entries WHERE action='set_props')=2 BEGIN SELECT RAISE(ABORT,'账本写入失败'); END`);
    const before = p.layout();
    expect(p.duplicate()).toMatchObject({ ok: false, message: '账本写入失败' });
    expect(p.layout()).toEqual(before);
    for (const row of rows)
      expect(p.records.read(row)).toMatchObject({ revision: 1, values: { [p.columnId]: 3 } });
    expect(p.db.prepare('SELECT * FROM base_column_changes').all()).toEqual([]);
    p.db.exec('DROP TRIGGER refuse_second');
    expect(p.duplicate()).toMatchObject({ ok: true });
  } finally {
    p.close();
  }
});

it.runIf(process.env.LINNYA_BENCH_COLUMN_COPY === '1')(
  '磁盘库复制十万行非空字段，在首尾读回新列、来源和版本',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'linnya-column-copy-'));
    try {
      const p = await setup(join(directory, 'workspace.sqlite'));
      try {
        const { db, tableId, columnId, records } = p;
        const tag = records.readOwnedTagId(tableId);
        assert(tag);
        createWorkspaceWriteTransaction(db, () => {
          db.prepare('INSERT OR IGNORE INTO semantic_record_containers(id) VALUES(?)').run(tableId);
          const row = db.prepare(
            'INSERT INTO semantic_records(id,container_id,position_key) VALUES(?,?,?)'
          );
          const tags = db.prepare(
            "INSERT INTO semantic_object_tags(object_kind,object_id,record_id,tag_id,created_at) VALUES('record',?,?,?,1)"
          );
          const values = db.prepare(
            "INSERT INTO semantic_object_values(object_kind,object_id,record_id,revision,property_values,updated_at) VALUES('record',?,?,1,jsonb_object(?,?),1)"
          );
          for (let i = 0; i < 100_000; i++) {
            const id = String(i).padStart(6, '0');
            row.run(id, tableId, id);
            tags.run(id, id, tag);
            values.run(id, id, columnId, i);
          }
        })();
        db.pragma('wal_checkpoint(TRUNCATE)');
        const start = performance.now();
        const copy = p.duplicate();
        const duration = performance.now() - start;
        assert(copy.ok);
        const copied = copy.result.columnId;
        const facts = db
          .prepare('SELECT count(*) AS n FROM semantic_record_cell_sources WHERE field_id=?')
          .get(copied);
        expect(facts).toEqual({ n: 100_000 });
        for (const i of [0, 511, 512, 99_999]) {
          const id = String(i).padStart(6, '0');
          expect(records.read(id)).toMatchObject({
            revision: 2,
            values: { [columnId]: i, [copied]: i },
          });
          expect(records.readCellSource(id, copied)).toMatchObject({
            kind: 'user',
            writtenAt: expect.any(Number),
          });
        }
        console.info(`SQLite 复制十万行数字列并提交布局：${duration.toFixed(1)} ms`);
      } finally {
        p.close();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  300_000
);

it('按副本列排序时撤回复制返回独立错误码，移除排序后仍可撤回', async ({ onTestFinished }) => {
  const p = await attachProjectCli(await setup());
  onTestFinished(p.close);
  const copy = p.duplicate();
  assert(copy.ok && copy.result.changeId);
  const { columnId, changeId } = copy.result;
  function sort(enabled: boolean) {
    editLayout(p.db, p.projectId, p.tableId, p.layout().revision, {
      kind: 'update',
      id: p.viewId,
      patch: {
        order: enabled
          ? { hasSort: true, sorts: [{ columnId, direction: 'asc' }] }
          : { hasSort: false, sorts: [] },
      },
    });
  }
  const undo = (exit: number) =>
    p.command(
      ['structure', 'column-undo', p.tableId, String(p.layout().revision), changeId],
      undefined,
      exit
    );
  sort(true);
  const before = p.layout();
  expect(await undo(1)).toMatchObject({ code: 'duplicate_column_in_use' });
  expect(p.layout()).toEqual(before);
  sort(false);
  await undo(0);
  expect(p.layout().columns.map(c => c.columnId)).toEqual([p.columnId]);
});
