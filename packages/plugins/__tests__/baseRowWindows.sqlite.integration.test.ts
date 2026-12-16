import { expect, it, vi } from 'vitest';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import type { BaseRowQuery } from '../base/src/shared/definitions/rowWindow';
import { baseProject, legacyBaseWorkspace } from './fixtures/baseProject';
import { createBaseRendererRowSource } from '../base/src/renderer/features/rowWindowTransport';
import * as push from '@plugin/backend/pluginRendererPush';

const handlers = new Map<string, BackendPluginIpcHandler>();
const listeners = new Set<(payload: unknown) => void>();
vi.mock('@plugin/renderer/pluginIpcClient', () => ({
  invokeRendererPluginIpc: async (_plugin: string, channel: string, msg: unknown) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error('未登记的 IPC');
    return handler({}, msg);
  },
}));
vi.mock('@plugin/renderer/pluginPushClient', () => ({
  onRendererPluginPush: (_plugin: string, _channel: string, listen: (payload: unknown) => void) => {
    listeners.add(listen);
    return () => listeners.delete(listen);
  },
}));

it('reads a sorted filtered window through renderer IPC, relocates stale cursors and publishes only committed edits', async () => {
  const p = await baseProject();
  try {
    const { records, tableId } = p;
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    vi.spyOn(push, 'broadcastRendererPluginMessage').mockImplementation(
      (_id, _channel, payload) => {
        for (const listen of listeners) listen(payload);
      }
    );
    const writes = records.writeBatch(
      [1, 5, 2, 8, 4].map(n => ({
        kind: 'create',
        containerId: tableId,
        expectedRevision: 0,
        positionKey: String(n),
        cells: { price: { value: n }, stage: { value: n === 8 ? null : 'open' } },
      }))
    );
    if (writes.kind !== 'written') throw new Error(writes.failure.kind);
    const source = createBaseRendererRowSource();
    const query: BaseRowQuery = {
      containerId: tableId,
      sorts: [{ columnId: 'price', direction: 'desc' }],
      filter: { match: 'all', conditions: [{ op: 'eq', field: 'stage', value: 'open' }] },
    };
    const read = vi.spyOn(records, 'readWindow'),
      locate = vi.spyOn(records, 'locate');
    const page = await source.readWindow({
      ...query,
      columnIds: ['price', 'vendor'],
      window: { kind: 'range', start: 0, limit: 2 },
    });
    expect(page.rows.map(r => r.cells)).toEqual([
      { price: 5, vendor: null },
      { price: 4, vendor: null },
    ]);
    expect(locate).toHaveBeenCalledWith(expect.objectContaining({ containerId: tableId }), 0);
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        fieldIds: ['price', 'vendor'],
        start: expect.objectContaining({ kind: 'at' }),
      })
    );
    expect(await source.count(query)).toBe(4);
    const readWholeRow = vi.spyOn(records, 'read');
    expect(await source.locate(query, writes.receipts[3].id)).toBeNull();
    expect(await source.locate(query, writes.receipts[0].id)).toBe(3);
    expect(readWholeRow).not.toHaveBeenCalled();
    const listen = vi.fn(),
      stop = source.subscribe(tableId, listen),
      other = vi.fn(),
      stopOther = source.subscribe(p.otherId, other);
    const edit = {
      containerId: tableId,
      rowId: writes.receipts[0].id,
      columnId: 'price',
      expectedVersion: 1,
      value: 7,
    };
    expect((await source.writeCell(edit)).ok).toBe(true);
    expect(await source.writeCell(edit)).toMatchObject({ ok: false, code: 'version_conflict' });
    expect(await source.writeCell({ ...edit, containerId: p.otherId })).toMatchObject({
      ok: false,
      code: 'not_found',
    });
    expect(listen).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    stop();
    stopOther();
    if (!page.nextCursor) throw new Error('缺少游标');
    const next = await source.readWindow({
      ...query,
      columnIds: ['price'],
      window: { kind: 'cursor', after: page.nextCursor, limit: 2 },
    });
    expect(locate).toHaveBeenCalledWith(expect.anything(), 2);
    expect(next.rows.map(r => r.cells)).toEqual([{ price: 4 }, { price: 2 }]);
    expect(next.nextCursor).toBeNull();
    await expect(
      source.readWindow({
        ...query,
        filter: undefined,
        columnIds: [],
        window: { kind: 'cursor', after: page.nextCursor, limit: 1 },
      })
    ).rejects.toThrow('不属于');
    expect((await source.writeCell({ ...edit, expectedVersion: 2, value: 9 })).ok).toBe(true);
    expect(listen).toHaveBeenCalledTimes(1);
    await expect(
      source.count({
        ...query,
        filter: { match: 'all', conditions: [{ field: 'price', op: 'gt', value: 0 }] },
      })
    ).resolves.toBe(5);
  } finally {
    handlers.clear();
    listeners.clear();
    vi.restoreAllMocks();
    p.close();
  }
});

it('inserts after stable rows, moves and deletes with versions, and pastes a rectangle as one atomic record batch', async () => {
  const p = await baseProject(),
    containerId = p.tableId;
  try {
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    const notify = vi.spyOn(push, 'broadcastRendererPluginMessage').mockImplementation(() => {});
    const source = createBaseRendererRowSource(),
      ops = source.operations;
    const unsubscribe = source.subscribe(containerId, () => {});
    const add = async (name: string, afterRowId: string | null) => {
      const added = await ops.addRow({ containerId, afterRowId, cells: { vendor: name } });
      if (!added.ok) throw new Error(added.message);
      return added.result.rowId;
    };
    const page = () =>
      source.readWindow({
        containerId,
        columnIds: ['vendor', 'price'],
        sorts: [],
        window: { kind: 'range', start: 0, limit: 8 },
      });
    const a = await add('甲', null),
      c = await add('丙', a),
      b = await add('乙', a),
      head = await add('首', null);
    expect((await page()).rows.map(r => r.rowId)).toEqual([head, a, b, c]);
    expect(
      await ops.moveRow({ containerId, rowId: c, afterRowId: head, expectedVersion: 1 })
    ).toMatchObject({ ok: true, result: { rowId: c, version: 1 } });
    expect((await page()).rows.map(r => r.rowId)).toEqual([head, c, a, b]);
    const cell = (
      rowId: string,
      columnId: string,
      value: string | number,
      expectedVersion = 1
    ) => ({ rowId, columnId, value, expectedVersion });
    const values = [cell(a, 'price', 8), cell(b, 'vendor', ''), cell(a, 'vendor', '甲一')];
    const write = vi.spyOn(p.records, 'writeBatch');
    notify.mockClear();
    expect(await ops.writeCells({ containerId, cells: values })).toEqual({
      ok: true,
      result: [
        { rowId: a, columnId: 'price', version: 2, value: 8 },
        { rowId: b, columnId: 'vendor', version: 2, value: null },
        { rowId: a, columnId: 'vendor', version: 2, value: '甲一' },
      ],
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0]).toHaveLength(2);
    expect(notify).toHaveBeenCalledTimes(1);
    notify.mockClear();
    expect(
      await ops.writeCells({
        containerId,
        cells: [cell(a, 'price', 12, 2), cell(b, 'vendor', '再试')],
      })
    ).toMatchObject({
      ok: false,
      cells: [
        { rowId: a, code: 'rolled_back' },
        { rowId: b, code: 'version_conflict' },
      ],
    });
    expect(
      await ops.writeCells({
        containerId,
        cells: [cell(a, 'vendor', '丢弃', 2), cell(a, 'price', '面议', 2)],
      })
    ).toMatchObject({
      ok: false,
      cells: [
        { columnId: 'vendor', code: 'rolled_back' },
        { columnId: 'price', code: 'invalid_cell' },
      ],
    });
    expect((await page()).rows.find(r => r.rowId === a)).toEqual({
      rowId: a,
      version: 2,
      inTrash: false,
      sources: { price: { kind: 'user', writtenAt: expect.any(Number) }, vendor: { kind: 'user', writtenAt: expect.any(Number) } },
      presentation: { price: { sortKey: 8, text: '8.00' } },
      cells: { price: 8, vendor: '甲一' },
    });
    expect(await ops.deleteRow({ containerId, rowId: a, expectedVersion: 1 })).toMatchObject({
      ok: false,
      code: 'version_conflict',
    });
    expect(notify).not.toHaveBeenCalled();
    expect(await ops.deleteRow({ containerId, rowId: a, expectedVersion: 2 })).toMatchObject({
      ok: true,
    });
    expect(await ops.addRow({ containerId, afterRowId: a })).toMatchObject({
      ok: false,
      code: 'record_unavailable',
    });
    expect((await page()).rows.map(r => r.rowId)).toEqual([head, c, b]);
    let newest = head;
    for (let i = 0; i < 32; i++) newest = await add('补入', null);
    expect((await page()).rows[0].rowId).toBe(newest);
    const ties = p.records.writeBatch(
      [1, 2].map(() => ({
        kind: 'create',
        containerId: p.otherId,
        expectedRevision: 0,
        positionKey: 'same',
        cells: {},
      }))
    );
    if (ties.kind !== 'written') throw new Error('未创建同位置记录');
    const first = ties.receipts.map(r => r.id).sort()[0];
    expect(await ops.addRow({ containerId: p.otherId, afterRowId: first })).toMatchObject({
      ok: false,
      code: 'position_unavailable',
    });
    expect(p.records.count({ containerId: p.otherId }).total).toBe(2);
    unsubscribe();
  } finally {
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  }
});

it('keeps atomic paste intact and reports the committed prefix of an opted-in split paste on SQLite', async () => {
  const { legacyBaseWorkspace } = await import('./fixtures/baseProject');
  const { createBaseRows } = await import('../base/src/backend/features/rowWindow/runtime');
  const { changeColumn } = await import(
    '../base/src/backend/features/columnManagement/manageColumns'
  );
  const { createHostSemanticLayer } = await import(
    'src/app-hosts/linnya/application/semantic-schema'
  );
  const p = await legacyBaseWorkspace();
  try {
    const { db, projectId, tableId: containerId } = p;
    const tagId = createHostSemanticLayer(db).defineTag({ name: '盘点' }).id;
    vi.spyOn(push, 'broadcastRendererPluginMessage').mockImplementation(() => {});
    const field = changeColumn(db, projectId, {
      kind: 'create',
      containerId,
      viewId: null,
      tagId,
      name: '数量',
      type: 'number',
      expectedLayoutRevision: 0,
    });
    if (!field.ok) throw new Error(field.message);
    const columnId = field.result.columnId;
    const records = createBaseRows()(db, projectId).access.records;
    const seeded = records.writeBatch(
      Array.from({ length: 52 }, (_, i) => ({
        kind: 'create',
        containerId,
        expectedRevision: 0,
        positionKey: String(i),
        cells: { [columnId]: { value: 0 } },
      }))
    );
    if (seeded.kind !== 'written') throw new Error(seeded.failure.kind);
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    const ops = createBaseRendererRowSource().operations;
    if (!ops.writeCellChunks || !ops.restoreRow) throw new Error('正式表缺少批量粘贴或恢复能力');
    const cells = seeded.receipts.map(({ id, revision }, i) => ({
      rowId: id,
      columnId,
      value: 1,
      expectedVersion: i === 51 ? 0 : revision,
    }));
    const row = (i: number) => records.read(cells[i].rowId);
    expect(await ops.writeCells({ containerId, cells })).toMatchObject({
      ok: false,
      code: 'version_conflict',
    });
    expect(row(0)?.values[columnId]).toBe(0);
    expect(await ops.writeCellChunks({ containerId, cells })).toMatchObject({
      ok: false,
      code: 'version_conflict',
      committedRows: 50,
      rowId: cells[51].rowId,
    });
    expect(row(49)?.values[columnId]).toBe(1);
    expect(row(50)?.values[columnId]).toBe(0);
    expect(
      await ops.writeCellChunks({
        containerId,
        cells: cells.slice(50).map(c => ({ ...c, expectedVersion: 1 })),
      })
    ).toEqual({ ok: true, result: { committedRows: 2 } });
    const target = { containerId, rowId: cells[51].rowId };
    expect(await ops.deleteRow({ ...target, expectedVersion: 2 })).toMatchObject({ ok: true });
    expect(await ops.restoreRow({ ...target, expectedVersion: 3 })).toMatchObject({
      ok: true,
      result: { version: 4 },
    });
    expect(row(51)).toMatchObject({ inTrash: false, values: { [columnId]: 1 } });
    const generated = {
      kind: 'generation',
      batchId: 'recount',
      modelId: 'counter',
      inputRevision: 4,
      settingsRevision: 1,
    } as const;
    expect(
      records.write({
        kind: 'set',
        id: target.rowId,
        expectedRevision: 4,
        cells: { [columnId]: { value: 1, source: generated } },
      })
    ).toMatchObject({ kind: 'written', receipt: { revision: 4 } });
    const page = await createBaseRendererRowSource().readWindow({
      containerId,
      columnIds: [columnId],
      sorts: [],
      window: { kind: 'range', start: 0, limit: 52 },
    });
    expect(page.rows.find(r => r.rowId === target.rowId)?.sources).toEqual({
      [columnId]: { ...generated, writtenAt: expect.any(Number) },
    });
  } finally {
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  }
});

it('moves a selection across a page boundary and recycles up to 500 rows in one SQLite transaction', async () => {
  const p = await legacyBaseWorkspace();
  try {
    const { createSemanticRecordPort } = await import('@plugin/backend/semanticRecords');
    const records = createSemanticRecordPort(p.hookDb, p.projectId),
      containerId = p.tableId;
    const seed = (table: string, offset: number, length: number) => {
      const batch = records.writeBatch(
        Array.from({ length }, (_, i) => ({
          kind: 'create',
          containerId: table,
          expectedRevision: 0,
          positionKey: String(offset + i).padStart(5, '0'),
          cells: {},
        }))
      );
      if (batch.kind !== 'written') throw new Error(batch.failure.kind);
      return batch.receipts.map(r => ({ rowId: r.id, expectedVersion: r.revision }));
    };
    const rows = [...seed(containerId, 0, 500), ...seed(containerId, 500, 2)];
    const [foreign] = seed(p.otherId, 0, 1);
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    const pushed = vi.spyOn(push, 'broadcastRendererPluginMessage').mockImplementation(() => {});
    const { operations: ops, ...source } = createBaseRendererRowSource();
    const unsubscribe = source.subscribe(containerId, () => {});
    const query = { containerId, sorts: [] };
    const segment = async () =>
      (
        await source.readWindow({
          ...query,
          columnIds: [],
          window: { kind: 'range', start: 298, limit: 6 },
        })
      ).rows.map(r => r.rowId);
    const before = await segment();
    const block = [rows[499], rows[0], rows[298]];
    const afterRowId = rows[300].rowId;
    expect(
      await ops.moveRows({ containerId, rows: block, afterRowId: block[1].rowId })
    ).toMatchObject({ ok: false, code: 'invalid_position' });
    expect(
      await ops.moveRows({
        containerId,
        rows: [block[0], { ...block[1], expectedVersion: 99 }],
        afterRowId,
      })
    ).toMatchObject({ ok: false, code: 'version_conflict' });
    expect(await segment()).toEqual(before);
    expect(await ops.deleteRows({ containerId, rows: [rows[1], foreign] })).toMatchObject({
      ok: false,
      code: 'record_unavailable',
    });
    expect(
      await ops.deleteRows({ containerId, rows: [rows[1], { ...rows[2], expectedVersion: 99 }] })
    ).toMatchObject({ ok: false, code: 'version_conflict' });
    expect(await ops.deleteRows({ containerId, rows: rows.slice(0, 501) })).toMatchObject({
      ok: false,
      code: 'invalid_batch_size',
    });
    expect(await ops.moveRows({ containerId, rows: [rows[1], rows[1]], afterRowId })).toMatchObject(
      { ok: false, code: 'invalid_input' }
    );
    expect(await source.count(query)).toBe(502);
    expect(pushed).not.toHaveBeenCalled();
    const moved = await ops.moveRows({ containerId, rows: block, afterRowId });
    if (!moved.ok) throw new Error(moved.message);
    expect(moved.result.map(r => r.rowId)).toEqual(block.map(r => r.rowId));
    expect(await segment()).toEqual([
      afterRowId,
      ...block.map(r => r.rowId),
      rows[301].rowId,
      rows[302].rowId,
    ]);
    expect(pushed).toHaveBeenCalledTimes(1);
    const deleted = await ops.deleteRows({ containerId, rows: rows.slice(0, 500) });
    if (!deleted.ok) throw new Error(deleted.message);
    expect(deleted.result).toHaveLength(500);
    expect(await source.count(query)).toBe(2);
    expect(records.read(block[0].rowId)?.inTrash).toBe(true);
    expect(
      await ops.deleteRows({
        containerId,
        rows: [
          rows[500],
          { rowId: deleted.result[0].rowId, expectedVersion: deleted.result[0].version },
        ],
      })
    ).toMatchObject({ ok: false, code: 'record_unavailable' });
    expect(await source.count(query)).toBe(2);
    expect(pushed).toHaveBeenCalledTimes(2);
    const recycled = deleted.result.map(({ rowId, version }) => ({
      rowId,
      expectedVersion: version,
    }));
    const restore = (selection: typeof recycled) =>
      ops.restoreRows({ containerId, rows: selection });
    expect(
      await restore([...recycled.slice(0, -1), { ...recycled[499], expectedVersion: 99 }])
    ).toMatchObject({ ok: false, code: 'version_conflict' });
    expect(await restore([recycled[0], rows[500]])).toMatchObject({
      ok: false,
      code: 'record_unavailable',
    });
    expect(await restore([recycled[0], foreign])).toMatchObject({
      ok: false,
      code: 'record_unavailable',
    });
    expect(await restore([...recycled, rows[500]])).toMatchObject({
      ok: false,
      code: 'invalid_batch_size',
    });
    expect(await source.count(query)).toBe(2);
    expect(pushed).toHaveBeenCalledTimes(2);
    expect(await restore(recycled)).toEqual({
      ok: true,
      result: recycled.map(r => ({ rowId: r.rowId, version: r.expectedVersion + 1 })),
    });
    expect(await source.count(query)).toBe(502);
    expect(pushed).toHaveBeenCalledTimes(3);
    unsubscribe();
  } finally {
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  }
});

it('stops delivery for a closed renderer session and releases remaining pages when the plugin stops', async () => {
  const p = await baseProject();
  const { createBackendPluginRendererEvent } = await import(
    'src/plugin-sdk/backend/pluginIpcRuntime'
  );
  try {
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    const handler = handlers.get('base:rows');
    if (!handler) throw new Error('缺少行通道');
    const received = vi.spyOn(push, 'broadcastRendererPluginMessage').mockImplementation(() => {});
    const a = new AbortController(),
      b = new AbortController();
    for (const [session, controller] of [
      ['first', a],
      ['second', b],
    ] as const) {
      await handler(
        createBackendPluginRendererEvent({ rendererSessionId: session, signal: controller.signal }),
        { op: 'watch', request: { containerId: p.tableId, subscriptionId: session } }
      );
    }
    const append = () =>
      p.records.write({
        kind: 'create',
        expectedRevision: 0,
        containerId: p.tableId,
        positionKey: 'b',
        cells: {},
      });
    a.abort();
    expect(append().kind).toBe('written');
    await Promise.resolve();
    expect(received).toHaveBeenCalledTimes(1);
    expect(received).toHaveBeenCalledWith(
      'base',
      'base:row-changed',
      expect.objectContaining({ subscriptionId: 'second' })
    );
    for (const effect of p.plugin.runtimeEffects ?? [])
      await effect.deactivate('plugin-deactivation');
    expect(append().kind).toBe('written');
    await Promise.resolve();
    expect(received).toHaveBeenCalledTimes(1);
  } finally {
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  }
});

it('navigates expanded groups in screen order while whole-table reads keep container order', async ({
  onTestFinished,
}) => {
  const p = await baseProject();
  onTestFinished(p.close);
  const runtime = p.records;
  const created = runtime.writeBatch(
    [null, 'open', 'open'].map((stage, i) => ({
      kind: 'create',
      containerId: p.tableId,
      positionKey: String(i),
      expectedRevision: 0,
      cells: { stage: { value: stage } },
    }))
  );
  if (created.kind !== 'written') throw new Error(created.failure.kind);
  const { createBaseRows } = await import('../base/src/backend/features/rowWindow/runtime');
  const { groupedDetail } = await import(
    '../base/src/renderer/features/baseDocument/groupedDetail'
  );
  const { buildGroupSections } = await import(
    '../base/src/renderer/features/grid/functions/gridGrouping'
  );
  const { readRowsByQuery } = await import(
    '../base/src/renderer/features/rowWindowTransport/queryRowReader'
  );
  const { source } = createBaseRows(p.open)(p.db, p.projectId);
  const query = { containerId: p.tableId, sorts: [], filter: { kind: 'all', terms: [] } } as const;
  const { groups } = await source.groups(query, 'stage');
  const view = (closed: Set<string>) =>
    groupedDetail(
      source,
      { columnId: 'stage' },
      buildGroupSections(groups, closed).sections,
      () => null
    );
  const [empty, first, second] = created.receipts;
  const all = view(new Set());
  expect(await all.locate(query, empty.id)).toBe(2);
  expect(
    (
      await all.readWindow({
        ...query,
        columnIds: [],
        window: { kind: 'range', start: 1, limit: 2 },
      })
    ).rows.map(r => r.rowId)
  ).toEqual([second.id, empty.id]);
  const collapsed = view(new Set(['s:open']));
  expect(await collapsed.count(query)).toBe(1);
  expect(await collapsed.locate(query, first.id)).toBeNull();
  expect(await collapsed.locate(query, empty.id)).toBe(0);
  // 折叠组里的记录（例如从被引用列表点进来）按全表读，走按给定查询读的入口，仍是录入顺序里的第二条。
  expect(await readRowsByQuery(source).locate({ containerId: p.tableId, sorts: [] }, first.id)).toBe(1);
});

it('tracks and switches group occurrences for a multi-select row appearing in two expanded groups', async ({
  onTestFinished,
}) => {
  const p = await baseProject();
  onTestFinished(p.close);
  const { editLayout } = await import('../base/src/backend/features/baseDocument/editLayout');
  editLayout(p.db, p.projectId, p.tableId, 1, {
    kind: 'bind',
    columns: [
      { columnId: 'vendor', type: 'text', label: '供应商', settings: { multiline: true } },
      { columnId: 'price', type: 'number', label: '报价', settings: { decimalPlaces: 2 } },
      { columnId: 'stage', type: 'status' },
      { columnId: 'link', type: 'relation' },
      {
        columnId: 'tags',
        type: 'multi_select',
        label: '标签',
        options: [
          { id: 'alpha', name: '甲' },
          { id: 'beta', name: '乙' },
        ],
      },
    ],
  });
  const created = p.records.writeBatch([
    {
      kind: 'create',
      containerId: p.tableId,
      positionKey: '0',
      expectedRevision: 0,
      cells: { vendor: { value: '仅甲' }, tags: { value: ['alpha'] } },
    },
    {
      kind: 'create',
      containerId: p.tableId,
      positionKey: '1',
      expectedRevision: 0,
      cells: { vendor: { value: '双标签' }, tags: { value: ['alpha', 'beta'] } },
    },
    {
      kind: 'create',
      containerId: p.tableId,
      positionKey: '2',
      expectedRevision: 0,
      cells: { vendor: { value: '仅乙' }, tags: { value: ['beta'] } },
    },
  ]);
  if (created.kind !== 'written') throw new Error(created.failure.kind);
  const { createBaseRows } = await import('../base/src/backend/features/rowWindow/runtime');
  const { groupedDetail } = await import(
    '../base/src/renderer/features/baseDocument/groupedDetail'
  );
  const { buildGroupSections } = await import(
    '../base/src/renderer/features/grid/functions/gridGrouping'
  );
  const { source } = createBaseRows(p.open)(p.db, p.projectId);
  const query = { containerId: p.tableId, sorts: [], filter: { kind: 'all', terms: [] } } as const;
  const { groups } = await source.groups(query, 'tags');
  const { sections } = buildGroupSections(groups, new Set());
  const shared = created.receipts[1];
  const firstSection = sections[0];
  const secondSection = sections[1];
  let activeCell: { rowId: string | null; rowIndex: number } | null = {
    rowId: shared.id,
    rowIndex: firstSection.endFlatIndex,
  };
  const view = groupedDetail(source, { columnId: 'tags' }, sections, () => activeCell);

  // 从第一组打开双标签行，再经单行 readWindow 走到相邻第二组的同一行。
  expect(await view.count(query)).toBe(4);
  expect(await view.locate(query, shared.id)).toBe(1);
  expect(view.getCurrentGroupKeyId(shared.id)).toBe(firstSection.keyId);

  const nextPage = await view.readWindow({
    ...query,
    columnIds: ['vendor'],
    window: { kind: 'range', start: 2, limit: 1 },
  });
  expect(nextPage.rows[0]?.rowId).toBe(shared.id);
  expect(view.getCurrentGroupKeyId(shared.id)).toBe(secondSection.keyId);
  // 内部刷新仍记住刚浏览到的第二组，不跳回第一组。
  expect(await view.locate(query, shared.id)).toBe(2);

  // 从视图显式点回第一组里的同一行，清除旧记忆后回到第一组位置。
  activeCell = { rowId: shared.id, rowIndex: firstSection.endFlatIndex };
  view.preferActiveGroup();
  expect(await view.locate(query, shared.id)).toBe(1);
  expect(view.getCurrentGroupKeyId(shared.id)).toBe(firstSection.keyId);
});

it('saves each card view through the renderer transport and rejects an outdated editor', async ({
  onTestFinished,
}) => {
  const p = await baseProject();
  onTestFinished(p.close);
  p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, h) =>
    handlers.set(channel, h)
  );
  onTestFinished(() => handlers.clear());
  const { editTableView, readCurrentLayout, saveViewSettings } = await import(
    '../base/src/renderer/features/rowWindowTransport'
  );
  const { tableId: containerId } = p;
  const add = async (id: string, type: 'kanban' | 'gallery', revision: number) =>
    editTableView(containerId, revision, {
      kind: 'add',
      view: {
        id,
        type,
        name: id,
        visibleColumns: [{ columnId: 'vendor' }, { columnId: 'price' }],
        filter: { kind: 'all', terms: [] },
        group: null,
        order: { hasSort: false, sorts: [] },
        rowHeight: 36,
      },
    });
  const second = await add('board', 'kanban', 1),
    revision = await add('gallery', 'gallery', second);
  const request = { containerId, expectedLayoutRevision: revision, viewId: 'board' };
  const save = await saveViewSettings({
    ...request,
    patch: { group: { columnId: 'stage' }, visibleColumns: [{ columnId: 'vendor' }] },
  });
  if (!save.ok) throw new Error(save.message);
  expect(await saveViewSettings({ ...request, patch: { group: null } })).toMatchObject({
    ok: false,
    code: 'version_conflict',
  });
  expect(
    await saveViewSettings({
      ...request,
      expectedLayoutRevision: save.result.revision,
      patch: { visibleColumns: [{ columnId: 'price' }] },
    })
  ).toMatchObject({ ok: false, code: 'invalid_columns' });
  const renamed = await editTableView(containerId, save.result.revision, {
    kind: 'update',
    id: 'gallery',
    patch: { name: '样品', coverColumnId: null },
  });
  expect((await readCurrentLayout(containerId)).views).toMatchObject([
    { id: 'board', group: { columnId: 'stage' }, visibleColumns: [{ columnId: 'vendor' }] },
    {
      id: 'gallery',
      name: '样品',
      group: null,
      visibleColumns: [{ columnId: 'vendor' }, { columnId: 'price' }],
      coverColumnId: null,
    },
  ]);
  await editTableView(containerId, renamed, { kind: 'remove', id: 'board' });
  expect((await readCurrentLayout(containerId)).views.map(v => v.id)).toEqual(['gallery']);
});
