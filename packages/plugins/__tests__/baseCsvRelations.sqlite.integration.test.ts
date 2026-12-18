import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { openCsvExport } from '../base/src/backend/features/csv/exportView';
import { importCsv, previewCsv } from '../base/src/backend/features/csv/importView';
import { exportCsv } from './fixtures/baseCsvExport';
import { csvWorkspace } from './fixtures/baseCsvWorkspace';

function supplierFixture(p: Awaited<ReturnType<typeof csvWorkspace>>) {
  const { tableId, otherId, runtime, add } = p;
  const name = add(otherId, { name: '公司', type: 'text' });
  add(tableId, { name: '供应商', type: 'relation', targetTableId: otherId });
  const { records } = runtime.access;
  const create = (value: string) => {
    const row = records.write({
      kind: 'create', containerId: otherId, expectedRevision: 0, positionKey: 'a',
      cells: { [name]: { value } },
    });
    assert(row.kind === 'written');
    return row.receipt;
  };
  const rename = (row: ReturnType<typeof create>, value: string) => {
    const result = records.write({
      kind: 'set', id: row.id, expectedRevision: row.revision, cells: { [name]: { value } },
    });
    assert(result.kind === 'written');
    return result.receipt;
  };
  return { create, rename };
}

it('分页导出读取的关联记录改名后拒绝发布混合结果', async ({ onTestFinished }) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, runtime } = p;
  const { create, rename } = supplierFixture(p);
  const original = create('甲');
  const imported = await importCsv(db, projectId, runtime, {
    text: '供应商\n' + '甲\n'.repeat(257), containerId: tableId, createColumns: [],
    key: 'page', expectedRevision: runtime.layoutFor(tableId).revision,
  });
  expect(imported).toMatchObject({ ok: true, committed: 257 });
  const csv = openCsvExport(db, runtime, tableId);
  await csv.chunks.next();
  await csv.chunks.next();
  expect(csv.count).toBe(256);
  rename(original, '乙');
  await expect(csv.chunks.next()).rejects.toThrow('重新导出');
  expect(csv.count).toBe(256);
  const retry = openCsvExport(db, runtime, tableId);
  let text = '';
  for await (const chunk of retry.chunks) text += Buffer.from(chunk).toString();
  expect(text.match(/乙/g)).toHaveLength(257);
});

it('续传先核对关联身份，拒绝同名接替，恢复原目标后可继续且完成重放不重新解析', async ({ onTestFinished }) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, runtime } = p;
  const { records } = runtime.access;
  const { create, rename } = supplierFixture(p);
  const original = create('甲');
  const req = {
    text: '供应商\n不存在\n' + '甲\n'.repeat(51), containerId: tableId, createColumns: [],
    key: 'supplier', expectedRevision: runtime.layoutFor(tableId).revision, skipInvalidRows: true,
  };
  const stop = new AbortController();
  const first = await importCsv(db, projectId, runtime, req, stop.signal, undefined, () => stop.abort());
  expect(first).toMatchObject({ ok: false, committed: 50, skipped: [{ row: 2 }] });
  // 模拟升级前写出的断点。即使当前名字看上去一致，也无法证明原来指向同一个目标。
  const oldFormat = db.prepare("UPDATE base_csv_imports SET mapping=json_remove(mapping,'$.relationDigests') WHERE intent=?");
  const checkpoint = db.prepare('SELECT mapping FROM base_csv_imports WHERE intent=?').pluck().get(req.key);
  oldFormat.run(req.key);
  expect(await importCsv(db, projectId, runtime, req)).toMatchObject({ ok: false, committed: 50 });
  db.prepare('UPDATE base_csv_imports SET mapping=? WHERE intent=?').run(checkpoint, req.key);
  const old = rename(original, '乙');
  const replacement = create('甲');
  expect(await importCsv(db, projectId, runtime, req)).toMatchObject({
    ok: false, committed: 50, message: expect.stringContaining('供应商'),
  });
  expect(records.count({ containerId: tableId }).total).toBe(50);
  rename(replacement, '丙');
  const restored = rename(old, '甲');
  expect(await importCsv(db, projectId, runtime, req)).toMatchObject({ ok: true, committed: 51 });
  rename(restored, '丁');
  expect(await importCsv(db, projectId, runtime, req)).toMatchObject({ ok: true, committed: 51 });
  expect(records.count({ containerId: tableId }).total).toBe(51);
});

async function tagDocument({ runtime, db, projectId, otherId }: Awaited<ReturnType<typeof csvWorkspace>>) {
  const tag = runtime.layoutFor(otherId).tableTagId;
  assert(tag);
  const { createHostSemanticLayer } = await import(
    'src/app-hosts/linnya/application/semantic-schema'
  );
  createHostSemanticLayer(db).tagObject(
    { projectId, ref: { kind: 'document', id: otherId }, expectedRevision: 0 },
    [tag]
  );
}

it('关联文档只在前一页出现时，末页仍核对它的名称', async ({ onTestFinished }) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, tableId, otherId, runtime, add } = p;
  const link = add(tableId, { name: '指向', type: 'relation', targetTableId: otherId });
  await tagDocument(p);
  const doc = { kind: 'document', id: otherId } as const;
  const rows = runtime.access.records.writeBatch(
    Array.from({ length: 257 }, (_, i) => ({
      kind: 'create' as const, containerId: tableId, expectedRevision: 0 as const,
      positionKey: String(i).padStart(4, '0'),
      cells: { [link]: { value: { kind: 'relation' as const, targets: i === 0 ? [doc] : [] } } },
    }))
  );
  assert(rows.kind === 'written');
  const csv = openCsvExport(db, runtime, tableId);
  await csv.chunks.next();
  await csv.chunks.next();
  expect(csv.count).toBe(256);
  db.prepare('UPDATE workspace_nodes SET name=? WHERE id=?').run('改名.base', otherId);
  await expect(csv.chunks.next()).rejects.toThrow('关联目标');
});

it('keeps a document link distinct from a same-named record on CSV reimport', async ({
  onTestFinished,
}) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, otherId, runtime, add } = p;
  const title = add(otherId, { type: 'text', name: '目标标题' }),
    link = add(tableId, { name: '指向', type: 'relation', targetTableId: otherId });
  await tagDocument(p);
  const { records } = runtime.access;
  assert(
    records.write({
      kind: 'create',
      expectedRevision: 0,
      containerId: otherId,
      positionKey: 'a',
      cells: { [title]: { value: '备选.base' } },
    }).kind === 'written'
  );
  const edge = { kind: 'document', id: otherId } as const;
  assert(
    records.write({
      kind: 'create',
      expectedRevision: 0,
      containerId: tableId,
      positionKey: 'a',
      cells: { [link]: { value: { kind: 'relation', targets: [edge] } } },
    }).kind === 'written'
  );
  const exported = await exportCsv(db, runtime, tableId);
  expect(exported.text).not.toContain(otherId);
  const pre = previewCsv(db, projectId, runtime, tableId, exported.text);
  expect(pre.invalidCells).toBe(0);
  expect(
    await importCsv(db, projectId, runtime, {
      containerId: tableId,
      expectedRevision: pre.revision,
      key: 'doc',
      createColumns: [],
      text: exported.text,
    })
  ).toMatchObject({ ok: true });
  expect(records.readBacklinks(edge)).toHaveLength(2);
});
