// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import BaseGrid from '../base/src/renderer/features/grid/ui/BaseGrid.vue';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { createPinia } from 'pinia';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import * as models from '@plugin/renderer/modelConfiguration';
import * as workspace from '@plugin/renderer/workspaceRuntime';
import { rowChanged } from '../base/src/shared/features/rowWindow/messages';
import { baseProject, baseWorkspace } from './fixtures/baseProject';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { readBaseContent, readLayout } from '../base/src/backend/features/baseDocument/content';
import { baseFileHandler } from '../base/src/renderer/features/baseDocument/fileHandler';
import BaseDocumentPage from '../base/src/renderer/features/baseDocument/BaseDocumentPage.vue';

const handlers = new Map<string, BackendPluginIpcHandler>();
// 只替换跨进程传输。SDK 必须检查后端原样返回的响应，才能发现真机无法打开文档的问题。
beforeEach(() => {
  vi.spyOn(models, 'readGenerationAvailability').mockResolvedValue({
    text: { available: true },
    image: { available: true },
  });
  vi.spyOn(models, 'subscribeModelConfigurationChanges').mockReturnValue(() => {});
  vi.stubGlobal('CSS', { escape: (id: string) => encodeURIComponent(id) });
  vi.stubGlobal('electronAPI', {
    'plugin:invoke': async (_plugin: string, channel: string, request: unknown) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error('缺少行窗口通道');
      return handler({}, request);
    },
  });
});
afterEach(() => vi.unstubAllGlobals());
vi.mock('@plugin/renderer/pluginPushClient', () => ({ onRendererPluginPush: () => () => {} }));
it('opens saved columns and switches the grid to a filtered, sorted price list through the record channel', async () => {
  const p = await baseProject(),
    node = document.createElement('main'),
    app = createApp(BaseDocumentPage).use(createPinia());
  document.body.append(node);
  const session = { type: 'base', documentId: p.tableId };
  try {
    // jsdom 不执行布局，给虚拟网格一个真实可用的视口尺寸。
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600);
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, h) =>
      handlers.set(channel, h)
    );
    const view = {
      id: 'all',
      type: 'grid',
      name: '全部',
      visibleColumns: [{ columnId: 'stage', width: 185 }, { columnId: 'vendor' }],
      filter: { match: 'all', conditions: [] },
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 36,
    } as const;
    editLayout(p.db, p.projectId, p.tableId, 1, {
      kind: 'add',
      view: {
        ...view,
        visibleColumns: [...view.visibleColumns],
        filter: { match: 'all', conditions: [] },
        order: { hasSort: false, sorts: [] },
      },
    });
    editLayout(p.db, p.projectId, p.tableId, 2, {
      kind: 'add',
      view: {
        ...view,
        id: 'quotes',
        name: '待核实',
        rowHeight: 56,
        visibleColumns: [{ columnId: 'price', width: 208 }],
        filter: { match: 'all', conditions: [{ op: 'eq', field: 'stage', value: 'open' }] },
        order: { hasSort: true, sorts: [{ columnId: 'price', direction: 'desc' }] },
      },
    });
    editLayout(p.db, p.projectId, p.tableId, 3, {
      kind: 'bind',
      columns: readLayout(p.db, p.tableId).columns.map(col =>
        col.columnId === 'stage'
          ? { ...col, label: '阶段', options: [{ id: 'open', name: '待核实' }] }
          : col
      ),
    });
    p.records.writeBatch(
      [2, 8, 9].map((price, i) => ({
        kind: 'create',
        containerId: p.tableId,
        expectedRevision: 0,
        positionKey: String(i),
        cells: {
          price: { value: price },
          vendor: { value: '甲' },
          stage: { value: i === 2 ? null : 'open' },
        },
      }))
    );
    vi.spyOn(workspace, 'readWorkspaceDocument').mockImplementation(async ({ documentId }) => ({
      success: true,
      data: { content: readBaseContent(p.db, documentId) },
    }));
    vi.spyOn(workspace, 'notifyWorkspaceDocumentOpened').mockResolvedValue({ success: true });
    vi.spyOn(workspace, 'subscribeWorkspaceMutations').mockReturnValue(() => {});
    const reads = vi.spyOn(p.records, 'readWindow');
    await baseFileHandler.open(session);
    app.mount(node);
    await vi.waitFor(() =>
      expect(node.querySelector('[role="grid"]')?.getAttribute('aria-rowcount')).toBe('4')
    );
    expect(node.querySelector('[role="columnheader"][data-column-id]')?.textContent).toContain('阶段');
    await vi.waitFor(() =>
      expect(node.querySelector('[role=gridcell][data-column-id=stage]')?.textContent?.trim()).toBe(
        '待核实'
      )
    );
    const tab = Array.from(node.querySelectorAll('button')).find(b => b.textContent === '待核实');
    expect(tab).toBeDefined();
    tab?.click();
    await nextTick();
    await vi.waitFor(() =>
      expect(node.querySelector('[role="grid"]')?.getAttribute('aria-rowcount')).toBe('3')
    );
    const header = node.querySelector<HTMLElement>('[role="columnheader"][data-column-id]');
    expect(header?.style.width).toBe('208px');
    expect(header?.textContent).toContain('报价');
    await vi.waitFor(() =>
      expect(
        Array.from(node.querySelectorAll('.base-grid__cell[data-column-id="price"]')).map(el =>
          el.textContent?.trim()
        )
      ).toEqual(['8.00', '2.00'])
    );
    expect(node.querySelector<HTMLElement>('.base-grid__row')?.style.height).toBe('56px');
    expect(reads).toHaveBeenCalledWith(
      expect.objectContaining({
        fieldIds: ['price'],
        query: expect.objectContaining({
          where: { kind: 'all', terms: [{ kind: 'equals', fieldId: 'stage', value: 'open' }] },
          sort: { kind: 'fields', fields: [{ fieldId: 'price', direction: 'desc' }] },
        }),
      })
    );
    const origin = node.querySelector<HTMLElement>('[role=gridcell][data-column-id=price]');
    origin?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    origin?.closest('.base-grid__row')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    await nextTick();
    const expand = node.querySelector<HTMLButtonElement>('[data-row-action="expand-detail"]');
    expect(expand).toBeTruthy();
    expand?.click();
    const position = () => node.querySelector('[data-detail-position]')?.textContent;
    await vi.waitFor(() => expect(position()).toContain('1 / 2'));
    node.querySelector<HTMLButtonElement>('[data-detail-nav=next]')?.click();
    await vi.waitFor(() => expect(position()).toContain('2 / 2'));
    node.querySelector<HTMLButtonElement>('[data-detail-nav=prev]')?.click();
    await vi.waitFor(() => expect(position()).toContain('1 / 2'));
    node.querySelector<HTMLButtonElement>('[data-detail-close]')?.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(origin));
    node.querySelector<HTMLButtonElement>('[data-toolbar-row-height] button')?.click();
    await nextTick();
    const tall = Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find(
      item => item.textContent?.trim() === '高'
    );
    expect(tall).toBeDefined();
    tall?.click();
    await vi.waitFor(() =>
      expect(readLayout(p.db, p.tableId).views.map(v => [v.id, v.rowHeight])).toEqual([
        ['all', 36],
        ['quotes', 88],
      ])
    );
  } finally {
    app.unmount();
    node.remove();
    await baseFileHandler.close?.(session);
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  }
});

it('saves visible column widths and order without the record port, retains the hidden fields and rejects stale layout edits', async () => {
  const p = await baseProject(),
    containerId = p.tableId;
  try {
    const { createBaseBackendPlugin } = await import('../base/src/backend');
    const { createBaseRendererRowSource } = await import(
      '../base/src/renderer/features/rowWindowTransport'
    );
    createBaseBackendPlugin().ipc?.register(
      { getServices: () => p.context },
      (_id, channel, handler) => handlers.set(channel, handler)
    );
    const { saveViewColumns } = createBaseRendererRowSource().operations;
    const full = ['vendor', 'price', 'link', 'stage'].map(columnId => ({ columnId, width: 150 }));
    const saved = await saveViewColumns({
      containerId,
      viewId: null,
      expectedLayoutRevision: 1,
      visibleColumns: full,
    });
    if (!saved.ok) throw new Error(saved.message);
    const { viewId, revision } = saved.result;
    const request = { containerId, viewId, expectedLayoutRevision: revision };
    for (const invalid of [
      [],
      full.slice(1),
      [full[0], full[0]],
      [full[0], { columnId: 'gone' }],
    ]) {
      expect(await saveViewColumns({ ...request, visibleColumns: invalid })).toMatchObject({
        ok: false,
        code: 'invalid_columns',
      });
    }
    expect(await saveViewColumns({ ...request, visibleColumns: [full[0]] })).toMatchObject({
      ok: true,
    });
    const visibleColumns = [
      { columnId: 'vendor', width: 173 },
      { columnId: 'stage', width: 220 },
    ];
    expect(await saveViewColumns({ ...request, visibleColumns })).toMatchObject({
      ok: false,
      code: 'version_conflict',
    });
    expect(
      await saveViewColumns({ ...request, expectedLayoutRevision: revision + 1, visibleColumns })
    ).toMatchObject({ ok: true, result: { viewId, revision: revision + 2 } });
    expect(readBaseContent(p.db, containerId)).toMatchObject({
      views: [{ id: viewId, visibleColumns }],
      columns: [
        { columnId: 'vendor' },
        { columnId: 'price' },
        { columnId: 'stage' },
        { columnId: 'link' },
      ],
    });
  } finally {
    handlers.clear();
    p.close();
  }
});

it('opens a view with a deleted filter, names the skipped condition and keeps the empty table usable', async () => {
  const { legacyBaseWorkspace } = await import('./fixtures/baseProject');
  const p = await legacyBaseWorkspace();
  const { createSqliteSemanticLayer } = await import('src/domains/semantic-layer');
  const { readWorkspaceDocumentIdentity } = await import(
    'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection'
  );
  const node = document.createElement('main'),
    app = createApp(BaseDocumentPage).use(createPinia());
  const session = { type: 'base', documentId: p.tableId };
  try {
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    const tag = createSqliteSemanticLayer(p.db, {
      read: id => readWorkspaceDocumentIdentity(p.db, id),
    }).defineTag({ name: '采购' });
    const { createBaseRendererRowSource } = await import(
      '../base/src/renderer/features/rowWindowTransport'
    );
    const ops = createBaseRendererRowSource().columnOperations;
    expect(await ops.listTags(p.tableId)).toContainEqual({ id: tag.id, name: '采购' });
    const added = await ops.apply({
      containerId: p.tableId,
      tagId: tag.id,
      kind: 'create',
      expectedLayoutRevision: 0,
      viewId: null,
      name: '复核摘要',
      type: 'text',
    });
    if (!added.ok) throw new Error(added.message);
    const { columnId } = added.result;
    editLayout(p.db, p.projectId, p.tableId, 1, {
      kind: 'add',
      view: {
        id: 'review',
        type: 'grid',
        name: '复核',
        visibleColumns: [{ columnId }],
        filter: { match: 'all', conditions: [{ field: columnId, op: 'eq', value: '待查' }] },
        order: { hasSort: false, sorts: [] },
        group: null,
        rowHeight: 36,
      },
    });
    // 先冻结文档 Hook 的旧响应，再经真实 IPC 打开。页面必须拿到最新字段定义。
    const content = readBaseContent(p.db, p.tableId);
    expect(
      await ops.previewType({ containerId: p.tableId, columnId, type: 'number' })
    ).toMatchObject({ ok: true, result: { affected: 0, cleared: 0 } });
    const removed = await ops.apply({
      containerId: p.tableId,
      columnId,
      kind: 'remove',
      expectedLayoutRevision: 2,
    });
    expect(removed.ok).toBe(true);
    vi.spyOn(workspace, 'readWorkspaceDocument').mockResolvedValue({
      success: true,
      data: { content },
    });
    vi.spyOn(workspace, 'notifyWorkspaceDocumentOpened').mockResolvedValue({ success: true });
    vi.spyOn(workspace, 'subscribeWorkspaceMutations').mockReturnValue(() => {});
    await baseFileHandler.open(session);
    app.mount(node);
    expect(node.querySelector('[role="status"]')?.textContent).toMatch(/复核摘要.*筛选条件已失效/u);
    expect(node.querySelector('.base-table')?.textContent).toContain('暂无列');
  } finally {
    app.unmount();
    await baseFileHandler.close?.(session);
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  }
});

it('keeps the open source cell readable when a referenced row is trashed in another table', async () => {
  const p = await baseProject();
  const node = document.createElement('main');
  const app = createApp(BaseDocumentPage).use(createPinia());
  const session = { type: 'base', documentId: p.tableId };
  document.body.append(node);
  try {
    const rendererPush = await import('@plugin/renderer/pluginPushClient');
    const backendPush = await import('@plugin/backend/pluginRendererPush');
    const { createBaseRendererRowSource } = await import(
      '../base/src/renderer/features/rowWindowTransport'
    );
    const listeners = new Set<(event: unknown) => void>();
    vi.spyOn(rendererPush, 'onRendererPluginPush').mockImplementation((_id, channel, cb) => {
      if (channel !== rowChanged) return () => {};
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    });
    vi.spyOn(backendPush, 'broadcastRendererPluginMessage').mockImplementation(
      (_id, _channel, payload) => {
        for (const notify of [...listeners]) notify(payload);
      }
    );
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600);
    editLayout(p.db, p.projectId, p.tableId, 1, {
      kind: 'add',
      view: {
        id: 'links',
        name: '引用',
        type: 'grid',
        visibleColumns: [{ columnId: 'link' }],
        filter: { match: 'all', conditions: [] },
        order: { hasSort: false, sorts: [] },
        group: null,
        rowHeight: 36,
      },
    });
    vi.spyOn(workspace, 'readWorkspaceDocument').mockResolvedValue({
      success: true,
      data: { content: readBaseContent(p.db, p.tableId) },
    });
    vi.spyOn(workspace, 'notifyWorkspaceDocumentOpened').mockResolvedValue({ success: true });
    vi.spyOn(workspace, 'subscribeWorkspaceMutations').mockReturnValue(() => {});
    const create = { kind: 'create', expectedRevision: 0, positionKey: 'a', cells: {} } as const;
    const dest = p.records.write({ ...create, containerId: p.otherId });
    if (dest.kind !== 'written') throw new Error(dest.kind);
    const id = dest.receipt.id;
    const from = p.records.write({
      ...create,
      containerId: p.tableId,
      cells: { link: { value: { kind: 'relation', targets: [{ kind: 'record', id }] } } },
    });
    if (from.kind !== 'written') throw new Error(from.kind);
    const transport = createBaseRendererRowSource();
    expect(await transport.readBacklinks?.(p.otherId, id)).toEqual([
      {
        id: from.receipt.id,
        fieldId: 'link',
        fieldLabel: '来源字段',
        source: {
          projectId: p.projectId,
          containerId: p.tableId,
          rowId: from.receipt.id,
          tableName: '报价.base',
          rowTitle: '未命名记录',
        },
      },
    ]);
    await baseFileHandler.open(session);
    app.mount(node);
    const cell = () =>
      node.querySelector('.base-grid__cell[data-column-id="link"]')?.textContent?.trim();
    await vi.waitFor(() => expect(cell()).toBe(`记录 ${id}`));
    const viewport = node.querySelector('[role="grid"]');
    expect(
      await transport.operations.deleteRow({
        containerId: p.otherId,
        rowId: id,
        expectedVersion: dest.receipt.revision,
      })
    ).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(cell()).toBe(`记录 ${id}（已移入回收站）`));
    expect(node.querySelector('[role="grid"]')).toBe(viewport);
  } finally {
    app.unmount();
    node.remove();
    await baseFileHandler.close?.(session);
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  }
});

async function openRecordPages() {
  const renderer = await import('@plugin/renderer/pluginPushClient');
  const backend = await import('@plugin/backend/pluginRendererPush');
  const p = await baseWorkspace();
  const { db, projectId, tableId: containerId } = p;
  const records = createSemanticRecordPort(db, projectId);
  const session = { type: 'base', documentId: containerId };
  const listeners = new Set<(event: unknown) => void>();
  const opened = new Map<HTMLElement, ReturnType<typeof createApp>>();
  const deltas: unknown[] = [];
  function mount() {
    const node = document.createElement('section');
    document.body.append(node);
    const app = createApp(BaseDocumentPage).use(createPinia());
    app.mount(node);
    opened.set(node, app);
    return node;
  }
  function close(node: HTMLElement) {
    opened.get(node)?.unmount();
    opened.delete(node);
    node.remove();
  }

  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600);
  vi.spyOn(workspace, 'readWorkspaceDocument').mockImplementation(async () => ({
    success: true,
    data: { content: readBaseContent(db, containerId) },
  }));
  vi.spyOn(workspace, 'notifyWorkspaceDocumentOpened').mockResolvedValue({ success: true });
  vi.spyOn(workspace, 'subscribeWorkspaceMutations').mockReturnValue(() => {});
  vi.spyOn(renderer, 'onRendererPluginPush').mockImplementation((_id, channel, cb) => {
    if (channel !== rowChanged) return () => {};
    listeners.add(cb);
    return () => listeners.delete(cb);
  });
  const pushes = vi
    .spyOn(backend, 'broadcastRendererPluginMessage')
    .mockImplementation((_id, _channel, payload) => {
      for (const notify of listeners) notify(payload);
    });
  p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
    handlers.set(channel, async (event, payload) => {
      const response = await handler(event, payload);
      if (typeof payload === 'object' && payload && 'op' in payload && payload.op === 'delta')
        deltas.push(response);
      return response;
    })
  );
  return { db, projectId, containerId, records, session, mount, close, listeners, pushes, deltas, async dispose() {
    for (const node of opened.keys()) close(node);
    await baseFileHandler.close?.(session);
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  } };
}

it('refreshes two open pages from committed SQLite changes and preserves a draft through a conflicting edit', async () => {
  const { createSemanticFieldPort } = await import('@plugin/backend/semanticFields');
  const { db, projectId, containerId, records, session, mount, close, listeners, pushes, deltas, dispose } = await openRecordPages();
  try {
    const added = changeColumn(db, projectId, {
      kind: 'create',
      containerId,
      expectedLayoutRevision: 0,
      name: '交付说明',
      type: 'text',
      viewId: null,
    });
    if (!added.ok) throw new Error(added.message);
    const field = added.result.columnId;
    await baseFileHandler.open(session);
    const a = mount(),
      b = mount();
    const count = (node: HTMLElement) =>
      node.querySelector('[role=grid]')?.getAttribute('aria-rowcount');
    await vi.waitFor(() => expect(count(b)).toBe('1'));
    const batch = records.writeBatch(
      Array.from({ length: 101 }, (_, i) => ({
        kind: 'create',
        containerId,
        positionKey: String(i).padStart(3, '0'),
        expectedRevision: 0,
        cells: { [field]: { value: `交付 ${i}` } },
      }))
    );
    if (batch.kind !== 'written') throw new Error(batch.failure.kind);
    const id = batch.receipts[0].id;
    const cell = (node: HTMLElement) =>
      node.querySelector<HTMLElement>(`[role=gridcell][data-row-id="${id}"]`);
    await vi.waitFor(() => {
      expect(count(a)).toBe('102');
      expect(cell(b)?.textContent?.trim()).toBe('交付 0');
    });
    expect(pushes).toHaveBeenCalledWith(
      'base',
      'base:row-changed',
      expect.objectContaining({ rows: null })
    );
    // 第一页编辑的同时，第二页通过正式 IPC 写同一格。草稿和焦点属于第一页，版本由后端裁决。
    cell(a)?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await nextTick();
    const input = a.querySelector<HTMLInputElement>('input.base-grid__editor-input');
    if (!input) throw new Error('缺少格子编辑器');
    input.focus();
    input.value = '本页草稿';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const { createBaseRendererRowSource } = await import(
      '../base/src/renderer/features/rowWindowTransport'
    );
    const otherPage = createBaseRendererRowSource();
    expect(
      await otherPage.writeCell({
        containerId,
        rowId: id,
        columnId: field,
        expectedVersion: 1,
        value: '另一页已确认',
      })
    ).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(cell(b)?.textContent?.trim()).toBe('另一页已确认'));
    expect(deltas).toContainEqual(
      expect.objectContaining({
        data: expect.objectContaining({
          rowIds: expect.arrayContaining([id]),
          updates: [expect.objectContaining({ rowId: id })],
        }),
      })
    );
    const tag = records.readOwnedTagId(containerId);
    if (!tag) throw new Error('缺少专属标签');
    createSemanticFieldPort(db, projectId, tag).rename(field, '已改名的说明');
    await vi.waitFor(() =>
      expect(b.querySelector('[role=columnheader][data-column-id]')?.textContent).toContain('已改名的说明')
    );
    expect(a.querySelector('input.base-grid__editor-input')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('本页草稿');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => {
      expect(document.body.querySelector('[data-conflict-latest]')?.textContent?.trim()).toBe(
        '另一页已确认'
      );
      expect(document.body.querySelector('[data-conflict-draft]')?.textContent?.trim()).toBe(
        '本页草稿'
      );
    });
    expect(records.read(id)?.values[field]).toBe('另一页已确认');
    document.body.querySelector<HTMLButtonElement>('[data-conflict-action=use-latest]')?.click();
    await vi.waitFor(() => {
      expect(cell(a)?.textContent?.trim()).toBe('另一页已确认');
      expect(a.querySelector('[role=columnheader][data-column-id]')?.textContent).toContain('已改名的说明');
    });
    close(a);
    await vi.waitFor(() => expect(listeners.size).toBe(1));
    pushes.mockClear();
    const trashed = records.write({ kind: 'trash', id, expectedRevision: 2 });
    if (trashed.kind !== 'written') throw new Error(trashed.kind);
    await vi.waitFor(() => expect(count(b)).toBe('101'));
    expect(pushes).toHaveBeenCalledTimes(1);
    expect(
      records.write({ kind: 'restore', id, expectedRevision: trashed.receipt.revision }).kind
    ).toBe('written');
    await vi.waitFor(() => {
      expect(count(b)).toBe('102');
      expect(cell(b)?.textContent?.trim()).toBe('另一页已确认');
    });
    cell(b)?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await nextTick();
    const localEdit = b.querySelector<HTMLInputElement>('input.base-grid__editor-input');
    if (!localEdit) throw new Error('缺少格子编辑器');
    localEdit.value = '准备交稿';
    localEdit.dispatchEvent(new Event('input', { bubbles: true }));
    localEdit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(records.read(id)?.values[field]).toBe('准备交稿'));
    const undo = b.querySelector<HTMLButtonElement>('[data-toolbar-trigger=undo]');
    await vi.waitFor(() => expect(undo?.disabled).toBe(false));
    const edited = records.read(id);
    if (!edited) throw new Error('缺少编辑后的记录');
    expect(
      records.write({
        kind: 'set',
        id,
        expectedRevision: edited.revision,
        cells: { [field]: { value: '已由他处交稿' } },
      }).kind
    ).toBe('written');
    undo?.click();
    await vi.waitFor(() => expect(b.textContent).toContain('有 1 格已被改动，未撤销'));
    expect(records.read(id)?.values[field]).toBe('已由他处交稿');
    close(b);
    await new Promise<void>(resolve => queueMicrotask(resolve));
    pushes.mockClear();
    createSemanticFieldPort(db, projectId, tag).rename(field, '终版');
    await new Promise<void>(resolve => queueMicrotask(resolve));
    expect(pushes).not.toHaveBeenCalled();
  } finally {
    await dispose();
  }
});

it('offers only rows of the relation target and reopens a grouped view with its saved search', async () => {
  const { baseWorkspace } = await import('./fixtures/baseProject');
  const {
    createBaseRendererRowSource,
    saveViewSettings,
    readCurrentLayout,
    searchRelationTargets,
  } = await import('../base/src/renderer/features/rowWindowTransport');
  const p = await baseWorkspace();
  try {
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, ch, h) => handlers.set(ch, h));
    const source = createBaseRendererRowSource();
    async function title(containerId: string) {
      const column = await source.columnOperations.apply({
        kind: 'create',
        containerId,
        viewId: null,
        expectedLayoutRevision: 0,
        name: containerId === p.tableId ? '样本名' : '对照名',
        type: 'text',
      });
      if (!column.ok) throw new Error(column.message);
      const row = await source.operations.addRow({
        containerId,
        afterRowId: null,
        cells: { [column.result.columnId]: '同名样本' },
      });
      if (!row.ok) throw new Error(row.message);
      return { columnId: column.result.columnId, rowId: row.result.rowId };
    }
    const own = await title(p.tableId),
      other = await title(p.otherId);
    const rel = await source.columnOperations.apply({
      kind: 'create',
      containerId: p.tableId,
      viewId: null,
      expectedLayoutRevision: 1,
      name: '关联供应商',
      type: 'relation',
      targetTableId: p.otherId,
    });
    if (!rel.ok) throw new Error(rel.message);
    expect(
      await searchRelationTargets({
        containerId: p.tableId,
        columnId: rel.result.columnId,
        query: '名样',
      })
    ).toEqual([expect.objectContaining({ id: other.rowId, title: '同名样本' })]);
    const patch = {
      group: { columnId: own.columnId },
      filter: { kind: 'all', terms: [{ kind: 'not_empty', fieldId: own.columnId }] },
      order: { hasSort: true, sorts: [{ columnId: own.columnId, direction: 'asc' }] },
      findText: '同名',
    } as const;
    const request = { containerId: p.tableId, viewId: null, expectedLayoutRevision: 2, patch };
    expect(await saveViewSettings(request)).toMatchObject({ ok: true });
    expect(await saveViewSettings(request)).toMatchObject({ ok: false, code: 'version_conflict' });
    const [saved] = (await readCurrentLayout(p.tableId)).views;
    expect(saved).toMatchObject(patch);
    const groups = await source.groups(
      { containerId: p.tableId, sorts: saved.order.sorts, filter: saved.filter },
      own.columnId
    );
    expect(groups.groups).toEqual([{ key: '同名样本', count: 1 }]);
    expect(
      await source.find(
        {
          containerId: p.tableId,
          sorts: saved.order.sorts,
          group: { columnId: own.columnId, key: groups.groups[0].key },
        },
        { columnIds: [own.columnId], text: saved.findText ?? '', fromIndex: 0, limit: 20 }
      )
    ).toMatchObject({ indices: [0] });

    // 同一视图中，空关系和已回收目标要有各自的组身份；详情也必须能读取已回收目标那组的来源行。
    const linked = await source.operations.addRow({
      containerId: p.tableId,
      afterRowId: null,
      cells: {
        [own.columnId]: '待重连样本',
        [rel.result.columnId]: { kind: 'relation', targets: [{ kind: 'record', id: other.rowId }] },
      },
    });
    if (!linked.ok) throw new Error(linked.message);
    expect(
      await source.operations.deleteRow({
        containerId: p.otherId,
        rowId: other.rowId,
        expectedVersion: 1,
      })
    ).toMatchObject({ ok: true });
    const layout = await readCurrentLayout(p.tableId);
    expect(
      await saveViewSettings({
        ...request,
        viewId: saved.id,
        expectedLayoutRevision: layout.revision,
        patch: { group: { columnId: rel.result.columnId } },
      })
    ).toMatchObject({ ok: true });
    vi.spyOn(workspace, 'readWorkspaceDocument').mockResolvedValue({
      success: true,
      data: { content: readBaseContent(p.db, p.tableId) },
    });
    vi.spyOn(workspace, 'notifyWorkspaceDocumentOpened').mockResolvedValue({ success: true });
    vi.spyOn(workspace, 'subscribeWorkspaceMutations').mockReturnValue(() => {});
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(420);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
    const session = { type: 'base', documentId: p.tableId };
    const app = createApp(BaseDocumentPage).use(createPinia());
    const node = document.createElement('main');
    document.body.append(node);
    await baseFileHandler.open(session);
    try {
      app.mount(node);
      await vi.waitFor(() => expect(node.querySelectorAll('[data-group-header]')).toHaveLength(2));
      expect(node.querySelector('[data-group-unavailable]')).not.toBeNull();
      const linkedCell = () =>
        node.querySelector<HTMLElement>(
          `[role=gridcell][data-row-id="${linked.result.rowId}"][data-column-id="${own.columnId}"]`
        );
      await vi.waitFor(() => expect(linkedCell()?.textContent).toContain('待重连样本'));
      linkedCell()?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      linkedCell()
        ?.closest('.base-grid__row')
        ?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await nextTick();
      node.querySelector<HTMLButtonElement>('[data-row-action="expand-detail"]')?.click();
      await vi.waitFor(() =>
        expect(node.querySelector('[data-detail-position]')?.textContent).toMatch(/[12] \/ 2/)
      );
    } finally {
      app.unmount();
      node.remove();
      await baseFileHandler.close?.(session);
      vi.restoreAllMocks();
    }
  } finally {
    handlers.clear();
    p.close();
  }
});

it('changes an open gallery from daily to monthly groups and restores its collapsed month on reopen', async () => {
  const { baseWorkspace } = await import('./fixtures/baseProject');
  const { createBaseRendererRowSource, readCurrentLayout } = await import(
    '../base/src/renderer/features/rowWindowTransport'
  );
  const p = await baseWorkspace();
  const session = { type: 'base', documentId: p.tableId };
  const node = document.createElement('main');
  document.body.append(node);
  const page = () => createApp(BaseDocumentPage).use(createPinia());
  let app = page();
  try {
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    vi.spyOn(workspace, 'readWorkspaceDocument').mockImplementation(async () => ({
      success: true,
      data: { content: readBaseContent(p.db, p.tableId) },
    }));
    vi.spyOn(workspace, 'notifyWorkspaceDocumentOpened').mockResolvedValue({ success: true });
    vi.spyOn(workspace, 'subscribeWorkspaceMutations').mockReturnValue(() => {});
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
    const source = createBaseRendererRowSource();
    const field = await source.columnOperations.apply({
      containerId: p.tableId,
      expectedLayoutRevision: 0,
      viewId: null,
      kind: 'create',
      type: 'date',
      name: '开展日',
    });
    if (!field.ok) throw new Error(field.message);
    const columnId = field.result.columnId;
    for (const day of ['2026-12-03', '2026-12-19']) {
      expect(
        await source.operations.addRow({
          containerId: p.tableId,
          afterRowId: null,
          cells: { [columnId]: day },
        })
      ).toMatchObject({ ok: true });
    }
    editLayout(p.db, p.projectId, p.tableId, 1, {
      kind: 'add',
      view: {
        id: 'exhibits',
        name: '展览',
        type: 'gallery',
        visibleColumns: [{ columnId }],
        filter: { kind: 'all', terms: [] },
        order: { hasSort: false, sorts: [] },
        group: { columnId, dateUnit: 'day' },
        rowHeight: 36,
      },
    });
    await baseFileHandler.open(session);
    app.mount(node);
    await vi.waitFor(() =>
      expect(node.querySelectorAll('[data-gallery-group-header]')).toHaveLength(2)
    );
    editLayout(p.db, p.projectId, p.tableId, 2, {
      kind: 'update',
      id: 'exhibits',
      patch: { group: { columnId, dateUnit: 'month' } },
    });
    // 页面保持挂载，模拟接纳命令行提交的新布局；旧日窗口不得用月粒度再次读取。
    await baseFileHandler.open(session);
    const month = '[data-gallery-group-key="s:2026-12"]';
    await vi.waitFor(() =>
      expect(node.querySelector(`${month} [data-gallery-group-count]`)?.textContent?.trim()).toBe(
        '2 条'
      )
    );
    node.querySelector<HTMLButtonElement>(`${month} [data-gallery-group-toggle]`)?.click();
    await vi.waitFor(async () =>
      expect((await readCurrentLayout(p.tableId)).views[0].collapsedGroupKeys).toEqual([
        's:2026-12',
      ])
    );
    app.unmount();
    await baseFileHandler.close?.(session);
    await baseFileHandler.open(session);
    app = page();
    app.mount(node);
    await vi.waitFor(() =>
      expect(node.querySelector(month)?.getAttribute('data-gallery-group-collapsed')).toBe('true')
    );
  } finally {
    app.unmount();
    await baseFileHandler.close?.(session);
    node.remove();
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  }
});

async function groupedGridScenario() {
  const p = await baseWorkspace();
  const node = document.createElement('main');
  const grid = shallowRef<InstanceType<typeof BaseGrid>>();
  document.body.append(node);
  let app: ReturnType<typeof createApp> | undefined;
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600);
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    const backend = await import('@plugin/backend/pluginRendererPush');
    vi.spyOn(backend, 'broadcastRendererPluginMessage').mockImplementation(() => {});
    const viewId = 'groups';
    editLayout(p.db, p.projectId, p.tableId, 0, {
      kind: 'add', view: { id: viewId, name: '分组', type: 'grid', visibleColumns: [],
        rowHeight: 36, filter: { kind: 'all', terms: [] }, order: { hasSort: false, sorts: [] }, group: null },
    });
    function column(name: string, type: 'text' | 'multi_select' = 'text') {
      const result = changeColumn(p.db, p.projectId, { kind: 'create', viewId, type, name, options: type === 'multi_select' ? [{ name: '甲' }, { name: '乙' }] : undefined,
        containerId: p.tableId, expectedLayoutRevision: readLayout(p.db, p.tableId).revision });
      assert(result.ok);
      return result.result.columnId;
    }
    const { createBaseRendererRowSource } = await import('../base/src/renderer/features/rowWindowTransport');
    function mount(group: string, title: string) {
    const source = createBaseRendererRowSource();
    app = createApp({ setup: () => () => h(BaseGrid, { ref: grid, clipboardWriter: async () => {},
      table: { source, containerId: p.tableId, columnIds: [title], groupColumnId: group },
      columns: [{ id: title, label: '标题', type: 'text', width: 160 }] }) }).use(createPinia());
    app.mount(node);
    }
    return { p, node, grid, column, mount, dispose() {
    app?.unmount();
    node.remove();
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
      } };
}

it('pastes across cold group blocks without modifying records in another group', async () => {
  const { p, node, grid, column, mount, dispose } = await groupedGridScenario();
  try {
    const group = column('分组'), title = column('标题');
    const records = createSemanticRecordPort(p.db, p.projectId);
    const ids: string[] = [];
    // 入库顺序和屏幕组序相反，误用全表偏移时会写中合法但不属于选区的记录。
    for (let start = 0; start < 1200; start += 400) {
      const result = records.writeBatch(Array.from({ length: 400 }, (_, j) => {
        const i = start + j;
        return { kind: 'create' as const, containerId: p.tableId, expectedRevision: 0 as const,
          positionKey: String(i).padStart(6, '0'),
          cells: { [group]: { value: i < 600 ? 'B' : 'A' }, [title]: { value: 'old-' + i } } };
      }));
      assert(result.kind === 'written');
      ids.push(...result.receipts.map(row => row.id));
    }
    mount(group, title);
    await vi.waitFor(() => expect(node.querySelector('[data-row-id="' + ids[600] + '"]')).toBeTruthy());
    assert(grid.value);
    await grid.value.focusCellById(ids[600], title);
    expect(await grid.value.pasteClipboardData({ text: Array.from({ length: 450 }, (_, i) => 'audit-' + i).join('\n') })).toBe(true);
    const mismatches = ids.filter((id, i) =>
      records.read(id)?.values[title] !== (i >= 600 && i < 1050 ? 'audit-' + (i - 600) : 'old-' + i));
    expect(mismatches).toHaveLength(0);
    expect((await grid.value.copySelection())?.text.split('\n').map(s => s.trimEnd()))
      .toEqual(Array.from({ length: 450 }, (_, i) => 'audit-' + i));
    await grid.value.undo();
    expect(ids.filter((id, i) => records.read(id)?.values[title] !== 'old-' + i)).toHaveLength(0);
  } finally { dispose(); }
});

it('refreshes the sum and count together after an external batch invalidates the whole window', async () => {
  const { db, projectId, containerId, records, session, mount, dispose } = await openRecordPages();
  try {
    const created = changeColumn(db, projectId, { kind: 'create', containerId, expectedLayoutRevision: 0,
      name: '金额', type: 'number', viewId: null });
    assert(created.ok);
    const field = created.result.columnId;
    editLayout(db, projectId, containerId, readLayout(db, containerId).revision, { kind: 'add',
      view: { id: 'total', name: '合计', type: 'grid', visibleColumns: [{ columnId: field }],
        rowHeight: 36, filter: { kind: 'all', terms: [] }, order: { hasSort: false, sorts: [] },
        group: null, statistics: { [field]: 'sum' } } });
    function insert(first: number, count: number) {
      const receipt = records.writeBatch(Array.from({ length: count }, (_, i) => ({ kind: 'create' as const,
        containerId, positionKey: String(first + i).padStart(4, '0'), expectedRevision: 0 as const,
        cells: { [field]: { value: 1 } } })));
      assert(receipt.kind === 'written');
    }
    insert(0, 1);
    await baseFileHandler.open(session);
    const node = mount();
    const value = () => node.querySelector('[data-summary-column-trigger="' + field + '"]')?.textContent?.trim();
    await vi.waitFor(() => expect(value()).toMatch(/1$/));
    insert(1, 101);
    await vi.waitFor(() => {
      expect(node.querySelector('[data-grid-record-count]')?.getAttribute('data-record-count')).toBe('102');
      expect(value()).toMatch(/102$/);
    });
  } finally {
    await dispose();
  }
});

it('counts and edits a record with two group memberships exactly once', async () => {
  const { p, node, grid, column, mount, dispose } = await groupedGridScenario();
  try {
    const group = column('标签', 'multi_select'), title = column('标题');
    const opts = readLayout(p.db, p.tableId).columns.find(c => c.columnId === group)?.options;
    assert(opts?.length === 2);
    const records = createSemanticRecordPort(p.db, p.projectId);
    const row = records.write({ kind: 'create', containerId: p.tableId, expectedRevision: 0,
      positionKey: 'a', cells: { [group]: { value: opts.map(o => o.id) }, [title]: { value: '原值' } } });
    assert(row.kind === 'written');
    mount(group, title);
    await vi.waitFor(() => expect(node.querySelectorAll('[role=gridcell][data-row-id="' + row.receipt.id + '"]')).toHaveLength(2));
    assert(grid.value);
    expect(node.querySelector('[data-grid-record-count]')?.getAttribute('data-record-count')).toBe('1');
    grid.value.toggleSelectAllRows();
    expect(grid.value.getCheckedRowCount()).toBe(1);
    expect(await grid.value.batchSetCheckedColumnValues(title, '新值')).toBe(true);
    expect(records.read(row.receipt.id)).toMatchObject({ revision: 2, values: { [title]: '新值' } });
  } finally { dispose(); }
});
