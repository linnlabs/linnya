// @vitest-environment jsdom
import { createBaseRendererRowSource } from '../base/src/renderer/features/rowWindowTransport';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import assert from 'node:assert/strict';
import { expect, it, vi } from 'vitest';
import type {
  SemanticRecordCondition,
  SemanticRecordChange,
} from '@plugin/backend/semanticRecords';
import { createHostSemanticLayer } from 'src/app-hosts/linnya/application/semantic-schema';
import { legacyBaseWorkspace } from './fixtures/baseProject';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import type { BaseColumnTypeId } from '../base/src/shared/definitions/columnTypes';

function purchaseColumns({
  db,
  projectId,
  tableId: containerId,
}: Awaited<ReturnType<typeof legacyBaseWorkspace>>) {
  const tagId = createHostSemanticLayer(db).defineTag({ name: '采购' }).id;
  const layout = () => readLayout(db, containerId);
  const add = (name: string, type: BaseColumnTypeId, choice = false) => {
    const r = changeColumn(db, projectId, {
      kind: 'create',
      containerId,
      tagId,
      name,
      type,
      viewId: null,
      expectedLayoutRevision: layout().revision,
      options: choice ? [{ name: '第一' }, { name: '第二' }] : undefined,
    });
    assert(r.ok);
    return r.result.columnId;
  };
  return { add, layout };
}

it('filters a purchase register by each scalar storage and retains nested conditions across field deletion and undo', async () => {
  const p = await legacyBaseWorkspace();
  try {
    const { db, projectId, tableId: containerId } = p;
    const { add, layout } = purchaseColumns(p);
    const title = add('品名', 'text'),
      number = add('单价', 'number'),
      url = add('目录链接', 'url'),
      day = add('到货日', 'date'),
      instant = add('审核时刻', 'datetime'),
      flag = add('批准', 'checkbox'),
      choice = add('渠道', 'select', true),
      status = add('阶段', 'status', true),
      multi = add('分类', 'multi_select', true);
    const option = (id: string, index: number) => {
      const item = layout().columns.find(c => c.columnId === id)?.options?.[index];
      assert(item);
      return item.id;
    };
    const channel = option(choice, 0),
      ready = option(status, 0),
      a = option(multi, 0),
      b = option(multi, 1);
    const { source, access } = createBaseRows()(db, projectId);
    const samples: Extract<SemanticRecordChange, { kind: 'create' }>['cells'][] = [
      {
        [title]: { value: 'Ａ_100%' },
        [number]: { value: 10 },
        [url]: { value: 'https://example.com/AA' },
        [day]: { value: '2026-01-02' },
        [instant]: { value: '2026-01-02T08:00:00+08:00' },
        [flag]: { value: false },
        [choice]: { value: channel },
        [status]: { value: ready },
        [multi]: { value: [a, b] },
      },
      {
        [title]: { value: '乙' },
        [number]: { value: 5 },
        [flag]: { value: true },
        [multi]: { value: [b] },
      },
      {},
    ];
    const created = access.records.writeBatch(
      samples.map((cells, i) => ({
        kind: 'create',
        expectedRevision: 0,
        containerId,
        positionKey: String(i),
        cells,
      }))
    );
    assert(created.kind === 'written');
    const ids = created.receipts.map(r => r.id);
    const check = async (term: SemanticRecordCondition, expected: number[]) => {
      const page = await source.readWindow({
        containerId,
        sorts: [],
        filter: { kind: 'all', terms: [term] },
        columnIds: [],
        window: { kind: 'range', start: 0, limit: 10 },
      });
      expect(page.rows.map(r => r.rowId)).toEqual(expected.map(i => ids[i]));
    };
    await check({ fieldId: title, kind: 'contains', value: 'a_100%' }, [0]);
    await check({ fieldId: url, kind: 'contains', value: '/aa' }, [0]);
    await check({ fieldId: number, kind: 'between', min: 5, max: 10 }, [0, 1]);
    await check({ fieldId: day, kind: 'gt', value: '2026-01-01' }, [0]);
    await check({ fieldId: instant, kind: 'equals', value: '2026-01-02T00:00:00Z' }, [0]);
    await check({ fieldId: flag, kind: 'checked', value: false }, [0, 2]);
    await check({ fieldId: flag, kind: 'equals', value: false }, [0]);
    await check({ fieldId: choice, kind: 'equals', value: channel }, [0]);
    await check({ fieldId: status, kind: 'any_of', optionIds: [ready] }, [0]);
    await check({ fieldId: multi, kind: 'none_of', optionIds: [a] }, [1, 2]);
    const view = {
      id: 'review',
      name: '复核',
      type: 'grid',
      visibleColumns: [{ columnId: title }],
      filter: {
        kind: 'all',
        terms: [
          { kind: 'not_empty', fieldId: title },
          { kind: 'any', terms: [{ kind: 'equals', fieldId: number, value: 5 }] },
        ],
      },
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 36,
    } as const;
    editLayout(db, projectId, containerId, layout().revision, {
      kind: 'add',
      view: {
        ...view,
        visibleColumns: [...view.visibleColumns],
        order: { hasSort: false, sorts: [] },
      },
    });
    const count = () => source.count({ containerId, sorts: [], filter: layout().views[0].filter });
    expect(await count()).toBe(1);
    const deleted = changeColumn(db, projectId, {
      kind: 'remove',
      columnId: number,
      containerId,
      expectedLayoutRevision: layout().revision,
    });
    assert(deleted.ok && deleted.result.changeId);
    expect(layout().views[0].invalidReferences).toEqual([
      { columnId: number, label: '单价', usage: 'filter' },
    ]);
    expect(await count()).toBe(2);
    assert(
      changeColumn(db, projectId, {
        kind: 'undo',
        changeId: deleted.result.changeId,
        containerId,
        expectedLayoutRevision: layout().revision,
      }).ok
    );
    expect(await count()).toBe(1);
  } finally {
    p.close();
  }
});

it('pages search hits within a multi-select group in the same three-key order as its SQLite windows', async () => {
  const p = await legacyBaseWorkspace();
  try {
    const { add, layout } = purchaseColumns(p);
    const amount = add('金额', 'number'),
      time = add('交付时刻', 'datetime'),
      name = add('产品', 'text'),
      tags = add('分类', 'multi_select', true);
    const opts = layout().columns.find(c => c.columnId === tags)?.options;
    assert(opts?.length === 2);
    const [a, b] = opts.map(o => o.id),
      containerId = p.tableId;
    const data: readonly [number | null, string | null, string | null, string[]][] = [
      [4, '2026-02-01T04:00:00+04:00', '件Ａ', [a, b]],
      [null, null, '件末', [a]],
      [4, null, '件晚', [a]],
      [4, '2026-02-01T00:00:00Z', '件Ｃ', [a]],
      [4, '2026-02-01T00:00:00Z', null, [a]],
      [6, null, '独立', [b]],
      [null, null, null, []],
    ];
    const { access } = createBaseRows()(p.db, p.projectId);
    const write = access.records.writeBatch(
      data.map(([price, when, title, options], i) => ({
        kind: 'create',
        containerId,
        expectedRevision: 0,
        positionKey: String(i),
        cells: {
          [amount]: { value: price },
          [time]: { value: when },
          [name]: { value: title },
          [tags]: { value: options },
        },
      }))
    );
    assert(write.kind === 'written');
    const ids = write.receipts.map(r => r.id);
    const handlers = new Map<string, BackendPluginIpcHandler>();
    p.plugin.ipc?.register({ getServices: () => p.context }, (_plugin, channel, handle) =>
      handlers.set(channel, handle)
    );
    vi.stubGlobal('electronAPI', {
      'plugin:invoke': async (_plugin: string, channel: string, payload: unknown) => {
        const handle = handlers.get(channel);
        assert(handle);
        return handle({}, payload);
      },
    });
    const source = createBaseRendererRowSource(),
      query = {
        containerId,
        sorts: [
          { columnId: amount, direction: 'desc' },
          { columnId: time, direction: 'asc' },
          { columnId: name, direction: 'desc' },
        ],
      } as const;
    const grouped = await source.groups(query, tags);
    expect(grouped.groups).toEqual([
      { key: a, count: 5 },
      { key: b, count: 2 },
      { key: null, count: 1 },
    ]);
    const filtered = {
      ...query,
      filter: { kind: 'all', terms: [{ kind: 'not_empty', fieldId: name }] },
    } as const;
    expect((await source.groups(filtered, tags)).groups).toEqual([
      { key: a, count: 4 },
      { key: b, count: 2 },
    ]);
    for (const { key, count } of grouped.groups) {
      const scope = { ...query, group: { columnId: tags, key } };
      expect(await source.count(scope)).toBe(count);
      const page = await source.readWindow({
        ...scope,
        columnIds: [name],
        window: { kind: 'range', start: 0, limit: 8 },
      });
      expect(page.rows.map(r => r.rowId)).toEqual(
        (key === a ? [3, 0, 4, 2, 1] : key === b ? [5, 0] : [6]).map(i => ids[i])
      );
    }
    const scope = { ...query, group: { columnId: tags, key: a } };
    const search = { columnIds: [name], text: '件', fromIndex: 0, limit: 2 };
    const first = await source.find(scope, search);
    expect(first.indices).toEqual([0, 1]);
    const next = await source.find(scope, { ...search, fromIndex: first.indices[1] + 1 });
    expect(next).toEqual({ indices: [3, 4], version: first.version });
    expect(await source.locate(scope, ids[1])).toBe(4);
    await expect(source.find(query, { ...search, columnIds: [amount] })).rejects.toThrow(
      '文字和网址'
    );
    await expect(source.groups(scope, tags)).rejects.toThrow('一层');

    // 组的顺序由后端统一决定：默认正序，倒序与按记录数时空值仍在最后；只差大小写的文字归一组，组名取原文。
    const keys = async (columnId: string, groupOrder?: 'asc' | 'desc' | 'count') =>
      (await source.groups({ ...query, groupOrder }, columnId)).groups.map(g => g.key);
    expect(await keys(amount)).toEqual([4, 6, null]);
    expect(await keys(amount, 'desc')).toEqual([6, 4, null]);
    expect(await keys(tags, 'desc')).toEqual([b, a, null]);
    const renamed = access.records.writeBatch(
      [
        [0, 'W-2'],
        [1, 'w-2'],
        [2, 'W-1'],
      ].map(([i, value]) => ({
        kind: 'set' as const,
        id: ids[Number(i)],
        expectedRevision: 1,
        cells: { [name]: { value } },
      }))
    );
    assert(renamed.kind === 'written');
    const named = (await source.groups({ ...query, groupOrder: 'count' }, name)).groups;
    expect(named[0]).toEqual({ key: 'w-2', count: 2, label: 'W-2' });
    expect(named.at(-1)?.key).toBeNull();
    expect((await keys(name)).slice(0, 2)).toEqual(['w-1', 'w-2']);
  } finally {
    vi.unstubAllGlobals();
    p.close();
  }
});
