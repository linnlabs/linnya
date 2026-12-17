import { expect, it } from 'vitest';
import { baseProject } from './fixtures/baseProject';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { readSmallTable } from '../base/src/backend/features/baseDocument/preview';
import { readWorkspaceNodeTextSnapshot } from 'src/features/workspace/infrastructure/sqlite/node-text-snapshot/nodeTextSnapshot.service';

it('persists independent view layouts and reads a bounded, filtered reference without granting text writes', async () => {
  const p = await baseProject();
  try {
    const { db, projectId, tableId, records } = p;
    const edit = (revision: number, change: Parameters<typeof editLayout>[4]) =>
      editLayout(db, projectId, tableId, revision, change);
    const view = {
      id: 'review',
      name: '待核实',
      type: 'grid',
      visibleColumns: [{ columnId: 'price' }],
      filter: { match: 'all', conditions: [] },
      order: { hasSort: false, sorts: [] },
      rowHeight: 36,
      group: null,
    } as const;
    edit(1, {
      kind: 'add',
      view: {
        ...view,
        visibleColumns: [...view.visibleColumns],
        filter: { match: 'all', conditions: [] },
        order: { hasSort: false, sorts: [] },
      },
    });
    const patch = {
      name: '复核报价',
      visibleColumns: [{ columnId: 'vendor', width: 280 }, { columnId: 'price' }],
      filter: { match: 'all', conditions: [{ field: 'stage', op: 'eq', value: 'open' }] },
      order: { hasSort: true, sorts: [{ columnId: 'price', direction: 'desc' }] },
      group: { columnId: 'stage' },
      rowHeight: 56,
    } satisfies Extract<Parameters<typeof editLayout>[4], { kind: 'update' }>['patch'];
    edit(2, { kind: 'update', id: 'review', patch });
    expect(() => edit(2, { kind: 'remove', id: 'review' })).toThrow('表格已更新（提交版本 2，当前版本 3）');
    expect(() =>
      edit(3, { kind: 'update', id: 'review', patch: { visibleColumns: [{ columnId: 'gone' }] } })
    ).toThrow('未绑定');
    expect(readLayout(db, tableId).views[0]).toMatchObject({
      ...patch,
      filter: { kind: 'all', terms: [{ fieldId: 'stage', kind: 'equals', value: 'open' }] },
    });
    expect(readWorkspaceNodeTextSnapshot(db, tableId)?.text).toContain('复核报价');
    expect(
      records.writeBatch(
        Array.from({ length: 12 }, (_, i) => ({
          kind: 'create',
          expectedRevision: 0,
          containerId: tableId,
          positionKey: String(i),
          cells: {
            vendor: { value: `供应商${i}` },
            price: { value: i },
            stage: { value: i === 11 ? null : 'open' },
          },
        }))
      ).kind
    ).toBe('written');
    const small = readSmallTable(p.hookDb, tableId, p.open, 'review');
    expect(small.total).toBe(11);
    expect(small.rows).toEqual(
      Array.from({ length: 8 }, (_, i) => [`供应商${10 - i}`, (10 - i).toFixed(2)])
    );
    const hook = p.plugin.documentTypeHooks?.[0];
    if (!hook?.preview || !hook.readVfsContent || !hook.writeDocument)
      throw new Error('缺少投影入口');
    const input = { documentId: tableId, context: p.context, widthPx: 320, pixelRatio: 1 };
    const preview = await hook.preview.render(input);
    expect(preview.revisionKey).toBe(await hook.preview.getRevision(input));
    expect(preview.detail).toMatchObject({
      format: 'text',
      text: expect.stringContaining('前 8 条，共 11 条'),
    });
    // sourceKey 是任务交付回执比对“交付后是否改过”用的版本标记，只读投影必须带出。
    expect(
      hook.readVfsContent({ db: p.hookDb, nodeId: tableId, nodeName: '报价', nodePath: '报价.base' })
        ?.metadata
    ).toEqual({ readOnlyProjection: true, sourceKey: expect.any(String) });
    expect(() =>
      hook.writeDocument?.({
        context: p.context,
        projectId,
        documentId: tableId,
        documentName: '报价',
        content: '覆盖',
      })
    ).toThrow('只读');
    edit(3, { kind: 'duplicate', id: 'review', newId: 'copy', name: '复核副本' });
    const [original, copy] = readLayout(db, tableId).views;
    expect(copy).toEqual({ ...original, id: 'copy', name: '复核副本' });
    edit(4, { kind: 'remove', id: 'review' });
    expect(readSmallTable(p.hookDb, tableId, p.open, 'copy')).toMatchObject({
      total: small.total,
      rows: small.rows,
    });
    edit(5, { kind: 'remove', id: 'copy' });
    expect(readLayout(db, tableId).views).toEqual([]);
    expect(records.count({ containerId: tableId }).total).toBe(12);
  } finally {
    p.close();
  }
});

it('opens historical view conditions without rewriting their stored intent and upgrades explicit edits', async () => {
  const p = await baseProject();
  try {
    const { db, projectId, tableId } = p;
    const initial = readLayout(db, tableId);
    const filter = {
      match: 'all',
      conditions: [
        { op: 'gte', field: 'price', value: 10 },
        { op: 'gte', field: 'vendor', value: '甲' },
      ],
    };
    const group = { columnId: 'due', dateUnit: 'month' };
    const old = {
      ...initial,
      columns: [...initial.columns, { columnId: 'due', type: 'date' }],
      views: [
        {
          id: 'old',
          name: '旧报价',
          type: 'grid',
          visibleColumns: [{ columnId: 'vendor' }],
          filter,
          order: { hasSort: false, sorts: [] },
          group,
          rowHeight: 36,
        },
      ],
    };
    // 由旧版本持久化的布局可能含有当时允许保存、却无法执行的条件。
    db.prepare('UPDATE base_documents SET content_json=? WHERE node_id=?').run(
      JSON.stringify(old),
      tableId
    );
    const view = () => readLayout(db, tableId).views[0];
    const valid = {
      kind: 'all',
      terms: [
        {
          kind: 'any',
          terms: [
            { kind: 'gt', fieldId: 'price', value: 10 },
            { kind: 'equals', fieldId: 'price', value: 10 },
          ],
        },
      ],
    };
    expect(view()).toMatchObject({
      filter: valid,
      group,
      invalidReferences: [{ columnId: 'vendor', usage: 'filter' }],
    });
    editLayout(db, projectId, tableId, initial.revision, {
      kind: 'update',
      id: 'old',
      patch: { rowHeight: 56 },
    });
    const { readStoredContent } = await import('../base/src/backend/features/baseDocument/content');
    expect(readStoredContent(p.hookDb, tableId)).toMatchObject({
      views: [{ filter, group, rowHeight: 56 }],
    });
    editLayout(db, projectId, tableId, initial.revision + 1, {
      kind: 'update',
      id: 'old',
      patch: {
        filter: { match: 'all', conditions: [{ op: 'gte', field: 'price', value: 10 }] },
        group: null,
      },
    });
    expect(readStoredContent(p.hookDb, tableId)).toMatchObject({
      views: [{ filter: valid, group: null }],
    });
    expect(view().invalidReferences).toBeUndefined();
  } finally {
    p.close();
  }
});

it('creates card views with three body fields and retains longer explicit layouts', async ({
  onTestFinished,
}) => {
  const p = await baseProject();
  onTestFinished(p.close);
  const { newView } = await import('../base/src/backend/features/baseDocument/newView');
  const layout = editLayout(p.db, p.projectId, p.tableId, 1, {
    kind: 'bind',
    columns: [
      { columnId: 'title', type: 'text' },
      { columnId: 'cover', type: 'image' },
      { columnId: 'phase', type: 'status' },
      ...Array.from({ length: 10 }, (_, i) => ({ columnId: `c${i}`, type: 'text' as const })),
    ],
  });
  let revision = layout.revision;
  for (const type of ['gallery', 'kanban'] as const) {
    const input: Parameters<typeof newView>[1] = {
      type,
      name: type,
      id: type,
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      rowHeight: 36,
      group: null,
    };
    const view = newView(layout, input);
    const saved = editLayout(p.db, p.projectId, p.tableId, revision, { kind: 'add', view });
    revision = saved.revision;
    expect(saved.views.at(-1)?.visibleColumns.map(c => c.columnId)).toEqual([
      'title',
      type === 'gallery' ? 'phase' : 'cover',
      'c0',
      'c1',
    ]);
  }
  const choices = layout.columns.slice(0, 8).map(c => ({ columnId: c.columnId }));
  const view = newView(layout, {
    ...readLayout(p.db, p.tableId).views[0],
    id: 'extended',
    visibleColumns: choices,
  });
  expect(
    editLayout(p.db, p.projectId, p.tableId, revision, { kind: 'add', view }).views.at(-1)
      ?.visibleColumns
  ).toEqual(choices);
});

it('reads a hidden title column through the row window and resolves the same title column on frontend and backend', async ({ onTestFinished }) => {
  const p = await baseProject();
  onTestFinished(p.close);
  const layout = editLayout(p.db, p.projectId, p.tableId, 1, {
    kind: 'bind',
    columns: [
      {
        columnId: 'stage',
        type: 'status',
        label: '阶段',
        options: [{ id: 'doing', name: '进行中', category: 'doing', color: 'blue' }],
      },
      { columnId: 'title', type: 'text', label: '标题' },
      { columnId: 'price', type: 'number', label: '报价' },
    ],
  });
  editLayout(p.db, p.projectId, p.tableId, layout.revision, {
    kind: 'add',
    view: {
      id: 'board',
      name: '看板',
      type: 'kanban',
      visibleColumns: [{ columnId: 'stage' }, { columnId: 'price' }],
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      group: { columnId: 'stage' },
      rowHeight: 36,
    },
  });
  const created = p.records.write({
    kind: 'create',
    containerId: p.tableId,
    expectedRevision: 0,
    positionKey: '1',
    cells: {
      stage: { value: 'doing' },
      title: { value: '隐藏标题值' },
      price: { value: 100 },
    },
  });
  if (created.kind !== 'written') throw new Error(created.kind);
  const current = readLayout(p.db, p.tableId);
  const viewColumns = current.views[0].visibleColumns.map(item =>
    current.columns.find(column => column.columnId === item.columnId)!
  );
  const { recordTitleColumn } = await import(
    '../base/src/shared/features/baseDocument/recordTitle'
  );
  const { titleField } = await import(
    '../base/src/backend/features/rowWindow/relationTitles'
  );
  expect(recordTitleColumn(current.columns, viewColumns)?.columnId).toBe('title');
  expect(titleField(current.columns)).toBe('title');
  const { createBaseRows } = await import(
    '../base/src/backend/features/rowWindow/runtime'
  );
  const { source } = createBaseRows(p.open)(p.db, p.projectId);
  const page = await source.readWindow({
    containerId: p.tableId,
    sorts: [],
    filter: { kind: 'all', terms: [] },
    columnIds: ['stage', 'price', 'title'],
    window: { kind: 'range', start: 0, limit: 1 },
  });
  expect(page.rows[0]?.cells.title).toBe('隐藏标题值');
  expect(page.rows[0]?.cells.stage).toBe('doing');
});

it('旧视图沿用首列冻结，四档行高和冻结范围随视图保存', async () => {
  const p = await baseProject();
  try {
    const { db, projectId, tableId } = p;
    const read = () => readLayout(db, tableId);
    const view = { id: 'sizing', name: '查看', type: 'grid', visibleColumns: [{ columnId: 'vendor' }, { columnId: 'price' }],
      rowHeight: 36, filter: { kind: 'all', terms: [] }, order: { hasSort: false, sorts: [] }, group: null } as const;
    editLayout(db, projectId, tableId, read().revision, { kind: 'add', view: { ...view, visibleColumns: [...view.visibleColumns],
      filter: { kind: 'all', terms: [] }, order: { hasSort: false, sorts: [] } } });
    expect(read().views[0].frozenColumnCount).toBeUndefined();
    for (const rowHeight of [36, 56, 88, 128] as const) {
      editLayout(db, projectId, tableId, read().revision, { kind: 'update', id: view.id, patch: { rowHeight, frozenColumnCount: 2 } });
      expect(read().views[0]).toMatchObject({ rowHeight, frozenColumnCount: 2 });
    }
    editLayout(db, projectId, tableId, read().revision, { kind: 'update', id: view.id, patch: { visibleColumns: [{ columnId: 'vendor' }] } });
    expect(read().views[0].frozenColumnCount).toBe(1);
  } finally { p.close(); }
});
