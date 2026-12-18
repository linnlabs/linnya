import { createdRowsReceipt } from './fixtures/baseCsvImport';
import { openCsvExport } from '../base/src/backend/features/csv/exportView';
import * as rendererPush from '@plugin/backend/pluginRendererPush';
import { createBackendPluginRendererEvent } from 'src/plugin-sdk/backend/pluginIpcRuntime';
import { csvIpc } from '../base/src/backend/adapters/csvIpc';
import { csvTransferStatus } from '../base/src/shared/features/csv/messages';
import * as projectReadRuntime from '@plugin/backend/projectReadRuntime';
import { listProjectAssetOriginalNames } from 'src/app-hosts/linnya/application/document-assets/projectReads';
import { registerDocumentAssetOwnership } from '@plugin/backend/documentAssetOwnership';
import assert from 'node:assert/strict';
import { expect, it, vi } from 'vitest';
import { baseWorkspace } from './fixtures/baseProject';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { exportCsv } from './fixtures/baseCsvExport';
import { importCsv, previewCsv } from '../base/src/backend/features/csv/importView';
import { csvLine, parseCsv } from '../base/src/backend/features/csv/delimitedText';
import type { BaseColumnMutation } from '../base/src/shared/definitions/columnOperations';
async function csvWorkspace() {
  const p = await baseWorkspace(),
    runtime = createBaseRows()(p.db, p.projectId);
  const add = (
    containerId: string,
    spec: Pick<
      Extract<BaseColumnMutation, { kind: 'create' }>,
      'name' | 'type' | 'options' | 'targetTableId'
    >
  ) => {
    const result = changeColumn(p.db, p.projectId, {
      kind: 'create',
      containerId,
      viewId: null,
      ...spec,
      expectedLayoutRevision: runtime.layoutFor(containerId).revision,
    });
    assert(result.ok, JSON.stringify(result));
    return result.result.columnId;
  };
  return { ...p, runtime, add };
}
it('allows corrected input to reuse an intent after strict preflight commits zero rows', async ({ onTestFinished }) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, runtime, add } = p;
  add(tableId, { name: '成本', type: 'number' });
  const request = { containerId: tableId, key: 'same-intent', createColumns: [],
    expectedRevision: runtime.layoutFor(tableId).revision };
  expect(await importCsv(db, projectId, runtime, { ...request, text: '成本\n坏值' }))
    .toMatchObject({ ok: false, committed: 0, failedRow: 2 });
  expect(db.prepare('SELECT intent FROM base_csv_imports WHERE table_id=?').all(tableId)).toEqual([]);
  expect(await importCsv(db, projectId, runtime, { ...request, text: '成本\n42' }))
    .toMatchObject({ ok: true, committed: 1 });
});

it('preflights by name, resumes an interrupted chunk and exports only visible sorted matching rows', async ({
  onTestFinished,
}) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, runtime, add } = p;
  const title = add(tableId, { name: '标题', type: 'text' }),
    cost = add(tableId, { name: '成本', type: 'number' });
  const text =
    csvLine(['标题', '成本', '备注', '未选']) +
    Array.from({ length: 126 }, (_, i) =>
      csvLine([i === 125 ? '=a,"b"\nc' : String(i).padStart(3, '0'), String(i), '文本', 'skip'])
    ).join('');
  const check = (text: string) => previewCsv(db, projectId, runtime, tableId, text);
  expect(check('标题,成本\na,xx')).toMatchObject({
    invalidCells: 1,
    issues: [{ row: 2, column: '成本', reason: expect.stringContaining('成本') }],
  });
  const invalid = await importCsv(db, projectId, runtime, {
    containerId: tableId,
    text: '标题,成本\na,xx',
    key: 'invalid-cost',
    expectedRevision: check(text).revision,
    createColumns: [],
  });
  expect(invalid).toMatchObject({
    ok: false,
    committed: 0,
    failedRow: 2,
    message: expect.stringContaining('成本'),
  });
  assert(!invalid.ok);
  expect(invalid.message).not.toContain(cost);
  const pre = check(text);
  expect(pre.sample).toHaveLength(20);
  expect(pre.invalidCells).toBe(0);
  const req = {
    containerId: tableId,
    text,
    key: 'import',
    expectedRevision: pre.revision,
    createColumns: ['备注'],
  };
  const controller = new AbortController();
  const first = await importCsv(db, projectId, runtime, req, controller.signal, undefined, () =>
    controller.abort()
  );
  expect(first).toMatchObject({ ok: false, committed: 50 });
  expect(await importCsv(db, projectId, runtime, req)).toMatchObject({ ok: true, committed: 126 });
  expect(await importCsv(db, projectId, runtime, req)).toMatchObject({ ok: true, committed: 126 });
  await expect(
    importCsv(db, projectId, runtime, { ...req, text: text + 'x,1,y,z\n' })
  ).rejects.toThrow('幂等键');
  const { records } = runtime.access;
  expect(records.count({ containerId: tableId }).total).toBe(126);
  const layout = runtime.layoutFor(tableId);
  expect(layout.columns.map(c => c.label)).toEqual(['标题', '成本', '备注']);
  editLayout(db, projectId, tableId, layout.revision, {
    kind: 'add',
    view: {
      id: 'filtered',
      name: '费用',
      type: 'grid',
      visibleColumns: [{ columnId: cost }, { columnId: title }],
      order: { hasSort: true, sorts: [{ columnId: cost, direction: 'desc' }] },
      filter: { kind: 'all', terms: [{ kind: 'gt', fieldId: cost, value: 122 }] },
      group: null,
      rowHeight: 36,
    },
  });
  const csv = await exportCsv(db, runtime, tableId, 'filtered');
  expect(Buffer.from(csv.text).subarray(0, 3).toString('hex')).toBe('efbbbf');
  expect(parseCsv(csv.text)).toEqual({
    names: ['成本', '标题'],
    rows: [
      ['125', '=a,"b"\nc'],
      ['124', '124'],
      ['123', '123'],
    ],
  });
  expect(
    records.readWindow({
      query: { containerId: tableId, sort: { kind: 'manual' } },
      limit: 1,
      fieldIds: [title],
    })
  ).toMatchObject({ rows: [{ values: { [title]: '000' } }] });
});
it('round trips quoted option names, dates and unique relation titles and skips attachments', async ({
  onTestFinished,
}) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, otherId, runtime, add } = p;
  const name = add(otherId, { name: '公司', type: 'text' }),
    link = add(tableId, { name: '供应商', type: 'relation', targetTableId: otherId });
  add(tableId, {
    name: '选择',
    type: 'multi_select',
    options: [{ name: '甲,乙' }, { name: '丙' }],
  });
  add(tableId, { name: '日期', type: 'date' });
  add(tableId, { name: '凭证', type: 'image' });
  const create = () =>
    runtime.access.records.write({
      kind: 'create',
      containerId: otherId,
      expectedRevision: 0,
      positionKey: 'a',
      cells: { [name]: { value: '商号' } },
    });
  const row = create();
  assert(row.kind === 'written');
  const text =
    csvLine(['供应商', '选择', '日期', '凭证']) +
    csvLine(['商号', JSON.stringify(['甲,乙', '丙']), '2024-02-29', 'receipt.jpg']);
  const pre = previewCsv(db, projectId, runtime, tableId, text);
  expect(pre).toMatchObject({
    invalidCells: 0,
    columns: expect.arrayContaining([
      { name: '凭证', action: 'skip', fieldId: expect.any(String), type: 'image', plainPercentCells: 0 },
    ]),
  });
  expect(
    await importCsv(db, projectId, runtime, {
      containerId: tableId,
      text,
      expectedRevision: pre.revision,
      key: 'once',
      createColumns: [],
    })
  ).toMatchObject({ ok: true });
  const values = runtime.access.records.readWindow({
    query: { containerId: tableId, sort: { kind: 'manual' } },
    fieldIds: [link],
    limit: 1,
  });
  expect(values).toMatchObject({
    rows: [{ values: { [link]: { targets: [{ id: row.receipt.id }] } } }],
  });
  const result = await exportCsv(db, runtime, tableId);
  expect(parseCsv(result.text).rows[0]).toEqual(['["商号"]', '["甲,乙","丙"]', '2024-02-29', '']);
  create();
  expect(previewCsv(db, projectId, runtime, tableId, result.text)).toMatchObject({
    invalidCells: 1,
  });
});

it('续传先核对关联身份，拒绝同名接替，恢复原目标后可继续且完成重放不重新解析', async ({ onTestFinished }) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, otherId, runtime, add } = p;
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

it('keeps a document link distinct from a same-named record on CSV reimport', async ({
  onTestFinished,
}) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, otherId, runtime, add } = p;
  const title = add(otherId, { type: 'text', name: '目标标题' }),
    link = add(tableId, { name: '指向', type: 'relation', targetTableId: otherId });
  const tag = runtime.layoutFor(otherId).tableTagId;
  assert(tag);
  const { createHostSemanticLayer } = await import(
    'src/app-hosts/linnya/application/semantic-schema'
  );
  createHostSemanticLayer(db).tagObject(
    { projectId, ref: { kind: 'document', id: otherId }, expectedRevision: 0 },
    [tag]
  );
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

it('exports the original upload name across tables and reports only genuinely unnamed assets', async ({
  onTestFinished,
}) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, otherId, add, runtime } = p;
  const names = vi
    .spyOn(projectReadRuntime, 'listProjectAssetOriginalNames')
    .mockImplementation((project, ids) => listProjectAssetOriginalNames(db, project, ids));
  onTestFinished(() => names.mockRestore());
  const image = add(tableId, { name: '扫描件', type: 'image' });
  db.transaction(() => {
    for (const id of ['scan', 'legacy'])
      db.prepare("INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,?,'local',1)").run(
        id,
        `asset:${id}`
      );
    registerDocumentAssetOwnership({
      database: db,
      documentId: otherId,
      assetIds: ['scan', 'legacy'],
      usageHint: 'content',
      fileNames: { scan: '原始,扫描.png' },
    });
  })();
  expect(
    runtime.access.records.write({
      kind: 'create',
      containerId: tableId,
      expectedRevision: 0,
      positionKey: 'a',
      cells: {
        [image]: { value: { kind: 'assets', assetIds: ['legacy', 'scan'], selectedAssetId: null } },
      },
    }).kind
  ).toBe('written');
  const csv = await exportCsv(db, runtime, tableId);
  expect(names).toHaveBeenCalledExactlyOnceWith(projectId, ['legacy', 'scan']);
  expect(parseCsv(csv.text).rows).toEqual([['["原始,扫描.png"]']]);
  expect(csv.unresolvedAssetIds).toEqual(['legacy']);
});

it('imports exported headers into independently named fields and ties the mapping to the retry key', async ({
  onTestFinished,
}) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, runtime } = p;
  const title = p.add(tableId, { name: '归档条目', type: 'text' });
  const flags = p.add(tableId, {
    name: '归档标签',
    type: 'multi_select',
    options: [{ name: '春' }, { name: '夏' }],
  });
  const text = csvLine(['选题', '标签']) + csvLine(['季节', '["春","夏"]']);
  const fields = { 选题: title, 标签: flags };
  const preview = previewCsv(db, projectId, runtime, tableId, text, { fields });
  expect(preview.columns.map(c => c.fieldId)).toEqual([title, flags]);
  expect(preview.invalidCells).toBe(0);
  const req = {
    containerId: tableId,
    text,
    fields,
    expectedRevision: preview.revision,
    createColumns: [],
    key: 'archive',
  };
  expect(await importCsv(db, projectId, runtime, req)).toMatchObject({ ok: true, committed: 1 });
  expect(
    await importCsv(db, projectId, runtime, { ...req, fields: { 标签: flags, 选题: title } })
  ).toMatchObject({ ok: true, committed: 1 });
  expect(parseCsv((await exportCsv(db, runtime, tableId)).text).rows).toEqual([
    ['季节', '["春","夏"]'],
  ]);
  await expect(
    importCsv(db, projectId, runtime, { ...req, fields: { 选题: title } })
  ).rejects.toThrow('幂等键');
  expect(() =>
    previewCsv(db, projectId, runtime, tableId, text, { fields: { 标签: title, 选题: title } })
  ).toThrow('同一目标字段');
});

it('matches identical CSV headers and option names to the destination table’s own fields', async ({
  onTestFinished,
}) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, runtime, tableId, otherId } = p;
  const source = p.add(tableId, { type: 'status', name: '状态', options: [{ name: '待办' }] });
  const destination = p.add(otherId, { type: 'status', name: '状态', options: [{ name: '待办' }] });
  const option = runtime.layoutFor(otherId).columns.find(c => c.columnId === destination)
    ?.options?.[0];
  assert(option);
  expect(destination).not.toBe(source);
  const text = csvLine(['状态']) + csvLine(['待办']);
  const preview = previewCsv(db, projectId, runtime, otherId, text);
  expect(preview).toMatchObject({
    columns: [{ fieldId: destination, action: 'match' }],
    invalidCells: 0,
  });
  expect(
    await importCsv(db, projectId, runtime, {
      containerId: otherId,
      text,
      expectedRevision: preview.revision,
      key: 'local-status',
      createColumns: [],
    })
  ).toMatchObject({ ok: true, committed: 1 });
  const { records } = runtime.access;
  expect(
    records.readWindow({
      query: { containerId: otherId, sort: { kind: 'manual' } },
      limit: 1,
      fieldIds: [destination],
    })
  ).toMatchObject({ rows: [{ values: { [destination]: option.id } }] });
  expect(records.count({ containerId: tableId }).total).toBe(0);
});

it('remaps matched headers and resumes valid rows with typed columns and the original rejection report', async ({
  onTestFinished,
}) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, runtime, tableId, add } = p;
  const original = add(tableId, { name: '原名', type: 'text' }),
    target = add(tableId, { name: '采用名', type: 'text' }),
    skip = add(tableId, { name: '忽略', type: 'number' });
  const text =
    csvLine(['原名', '忽略', '说明', '成本', '出版日', '状态', '标签']) +
    Array.from({ length: 55 }, (_, i) =>
      csvLine([
        `样本${i}`,
        '不解析',
        '说明',
        i === 4 ? '无' : String(i),
        i === 52 ? '本周' : '2026-05-01',
        i % 2 ? '已读' : '待阅',
        JSON.stringify(['甲', '乙']),
      ])
    ).join('');
  const fields = { 原名: target, 忽略: null },
    createTypes = {
      说明: 'text',
      成本: 'number',
      出版日: 'date',
      状态: 'select',
      标签: 'multi_select',
    } as const;
  const pre = previewCsv(db, projectId, runtime, tableId, text, { fields, createTypes });
  expect(pre.issues.map(i => [i.row, i.column])).toEqual([
    [6, '成本'],
    [54, '出版日'],
  ]);
  const req = {
    containerId: tableId,
    text,
    key: '编辑映射',
    expectedRevision: pre.revision,
    createColumns: [],
    fields,
    createTypes,
    skipInvalidRows: true,
  };
  const refused = await importCsv(db, projectId, runtime, { ...req, skipInvalidRows: false });
  expect(refused).toMatchObject({ ok: false, committed: 0, failedRow: 6 });
  expect(runtime.layoutFor(tableId).revision).toBe(pre.revision);
  const cancel = new AbortController();
  const partial = await importCsv(db, projectId, runtime, req, cancel.signal, undefined, () =>
    cancel.abort()
  );
  expect(partial).toMatchObject({ ok: false, committed: 50 });
  expect(partial.undo?.createdRows).toHaveLength(50);
  const done = await importCsv(db, projectId, runtime, req);
  expect(done).toMatchObject({
    ok: true,
    total: 55,
    committed: 53,
    skipped: [
      { row: 6, column: '成本', value: '无', code: 'invalid_cell', reason: expect.stringContaining('成本') },
      { row: 54, column: '出版日', value: '本周', code: 'invalid_cell', reason: expect.stringContaining('出版日') },
    ],
  });
  expect(done.undo?.createdRows).toHaveLength(3);
  // 撤销快照只随本次实际提交的回执返回，不持久化到断点表，幂等重放不重复携带 undo。
  const replayed = { ...done };
  delete replayed.undo;
  expect(await importCsv(db, projectId, runtime, req)).toEqual(replayed);
  await expect(
    importCsv(db, projectId, runtime, { ...req, skipInvalidRows: false })
  ).rejects.toThrow('幂等键');
  const layout = runtime.layoutFor(tableId);
  const result = runtime.access.records.readWindow({
    query: { containerId: tableId, sort: { kind: 'manual' } },
    fieldIds: layout.columns.map(c => c.columnId),
    limit: 100,
  });
  assert(result.kind === 'page');
  expect(result.rows).toHaveLength(53);
  expect(result.rows.some(r => r.values[target] === '样本4' || r.values[target] === '样本52')).toBe(
    false
  );
  expect(result.rows[0].values).not.toHaveProperty(original);
  expect(result.rows[0].values).not.toHaveProperty(skip);
  const labels = layout.columns.find(c => c.type === 'multi_select');
  assert(labels?.options);
  expect(labels.options.map(o => o.name)).toEqual(['甲', '乙']);
  expect(result.rows[0].values[labels.columnId]).toEqual(labels.options.map(o => o.id));
});

it('acknowledges a desktop CSV job, stops at a committed checkpoint, and resumes with the same key', async ({ onTestFinished }) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  p.add(p.tableId, { name: '金额', type: 'number' });
  const session = new AbortController(), request = new AbortController();
  const event = createBackendPluginRendererEvent({
    rendererSessionId: 'audit-csv', signal: request.signal, sessionSignal: session.signal,
  });
  const jobs = csvIpc(createBaseRows());
  onTestFinished(() => jobs.close());
  const send = (op: string, payload = {}) => jobs.handle(p.db, event, {
    op, containerId: p.tableId, key: 'same-job', ...payload,
  });
  const files = { expectedRevision: p.runtime.layoutFor(p.tableId).revision, createColumns: [],
    text: '金额\n' + Array.from({ length: 1000 }, (_, i) => String(i)).join('\n') };
  let cancelAtFirstCheckpoint = true;
  const progress = vi.spyOn(rendererPush, 'broadcastRendererPluginMessage').mockImplementation(() => {
    if (cancelAtFirstCheckpoint) void send('cancel');
  });
  onTestFinished(() => progress.mockRestore());
  await expect(send('import', files)).resolves.toBeNull();
  expect(await send('status')).toEqual({ state: 'running' });
  await vi.waitFor(async () => {
    const status = csvTransferStatus.parse(await send('status'));
    expect(status).toMatchObject({ state: 'finished', result: { ok: false, committed: 50, total: 1000 } });
  }, { interval: 2 });
  expect(p.runtime.access.records.count({ containerId: p.tableId }).total).toBe(50);
  cancelAtFirstCheckpoint = false;
  await send('release');
  await send('import', files);
  await vi.waitFor(async () => {
    expect(await send('status')).toMatchObject({ state: 'finished', result: { ok: true, committed: 1000 } });
  }, { timeout: 5000 });
  expect(p.runtime.access.records.count({ containerId: p.tableId }).total).toBe(1000);
  session.abort();
});

it.each(['data', 'layout', 'cancel'])(
  'stops a paginated export between SQLite pages after %s changes',
  async change => {
    const p = await csvWorkspace();
    try {
      const { runtime, tableId, db } = p;
      const title = p.add(tableId, { name: '标题', type: 'text' });
      const addRows = (start: number, count: number) => {
        const result = runtime.access.records.writeBatch(
          Array.from({ length: count }, (_, offset) => ({
            kind: 'create' as const,
            expectedRevision: 0 as const,
            containerId: tableId,
            positionKey: String(start + offset).padStart(5, '0'),
            cells: { [title]: { value: 'row-' + (start + offset) } },
          }))
        );
        expect(result).toMatchObject({ kind: 'written' });
      };
      addRows(0, 257);
      const controller = new AbortController();
      const csv = openCsvExport(db, runtime, tableId, undefined, controller.signal);
      await csv.chunks.next();
      await csv.chunks.next();
      expect(csv.count).toBe(256);
      if (change === 'cancel') controller.abort();
      else if (change === 'layout') p.add(tableId, { name: '备注', type: 'text' });
      else addRows(257, 1);
      await expect(csv.chunks.next()).rejects.toThrow();
      expect(csv.count).toBe(256);
    } finally {
      p.close();
    }
  }
);

it('round trips file links as one absolute path per line and rejects relative paths on import', async ({
  onTestFinished,
}) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, runtime, tableId } = p;
  const text =
    csvLine(['附件']) +
    csvLine(['/Users/me/合同/报价单.pdf\n/Volumes/example/素材']) +
    csvLine(['合同/报价单.pdf']);
  const createTypes = { 附件: 'file' } as const;
  const pre = previewCsv(db, projectId, runtime, tableId, text, { createTypes });
  // 相对路径不知道相对谁，整格拒收，不猜位置。
  expect(pre.issues.map(i => [i.row, i.column])).toEqual([[3, '附件']]);
  expect(
    await importCsv(db, projectId, runtime, {
      containerId: tableId,
      text,
      key: '文件列',
      expectedRevision: pre.revision,
      createColumns: [],
      createTypes,
      skipInvalidRows: true,
    })
  ).toMatchObject({ ok: true, committed: 1 });
  const column = runtime.layoutFor(tableId).columns.find(c => c.label === '附件');
  assert(column?.type === 'file');
  const window = runtime.access.records.readWindow({
    query: { containerId: tableId, sort: { kind: 'manual' } },
    fieldIds: [column.columnId],
    limit: 10,
  });
  assert(window.kind === 'page');
  expect(window.rows[0].values[column.columnId]).toEqual({
    kind: 'files',
    locators: [
      'file:///Users/me/%E5%90%88%E5%90%8C/%E6%8A%A5%E4%BB%B7%E5%8D%95.pdf',
      'file:///Volumes/example/%E7%B4%A0%E6%9D%90',
    ],
  });
  const exported = await exportCsv(db, runtime, tableId);
  expect(parseCsv(exported.text).rows).toEqual([
    ['/Users/me/合同/报价单.pdf\n/Volumes/example/素材'],
  ]);
});

// Agent 导入一万行时，created 全量列出会撑满上下文：超过 500 行只给首尾各 10 行和总数。
// 预检示例只用来核对列对不对，长格只给开头；界面上的人看预检不截。
it('keeps agent import receipts and preflight samples short for large files', async ({ onTestFinished }) => {
  const p = await csvWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, runtime, add } = p;
  add(tableId, { name: '标题', type: 'text' });
  const agent = { db, project: projectId };
  const csv = (count: number, prefix: string) =>
    csvLine(['标题']) + Array.from({ length: count }, (_, i) => csvLine([`${prefix}${i}`])).join('');
  const request = (key: string, text: string) => ({
    containerId: tableId,
    key,
    text,
    createColumns: [],
    expectedRevision: runtime.layoutFor(tableId).revision,
  });

  const small = await importCsv(db, projectId, runtime, request('small', csv(500, 'a')), undefined, agent);
  assert(small.ok && 'created' in small);
  expect(small.created).toHaveLength(500);
  expect(small).not.toHaveProperty('createdTotal');

  const large = await importCsv(db, projectId, runtime, request('large', csv(520, 'b')), undefined, agent);
  const { created } = createdRowsReceipt.parse(large);
  expect(large).toMatchObject({ committed: 520, createdTotal: 520, createdOmitted: 500 });
  expect(created.map(item => item.row)).toEqual([
    ...Array.from({ length: 10 }, (_, i) => i + 2),
    ...Array.from({ length: 10 }, (_, i) => i + 512),
  ]);
  const ids = new Set(runtime.access.records.readRows(tableId, created.map(c => c.id), []).map(r => r.id));
  expect(ids.size).toBe(20);
  // 界面导入不收集 created。
  const human = await importCsv(db, projectId, runtime, request('human', csv(3, 'c')));
  expect(human).not.toHaveProperty('created');

  const long = '长'.repeat(300);
  const text = csvLine(['标题']) + csvLine([long]);
  expect(previewCsv(db, projectId, runtime, tableId, text, {}, agent).sample).toEqual([
    [`${'长'.repeat(200)}…（已截断）`],
  ]);
  expect(previewCsv(db, projectId, runtime, tableId, text).sample).toEqual([[long]]);
});
