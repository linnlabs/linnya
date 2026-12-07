// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import * as workspace from '@plugin/renderer/workspaceRuntime';
import { baseProject } from './fixtures/baseProject';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { readBaseContent, readLayout } from '../base/src/backend/features/baseDocument/content';
import { baseFileHandler } from '../base/src/renderer/features/baseDocument/fileHandler';
import BaseDocumentPage from '../base/src/renderer/features/baseDocument/BaseDocumentPage.vue';

const handlers = new Map<string, BackendPluginIpcHandler>();
// 只替换跨进程传输。SDK 必须检查后端原样返回的响应，才能发现真机无法打开文档的问题。
beforeEach(() =>
  vi.stubGlobal('electronAPI', {
    'plugin:invoke': async (_plugin: string, channel: string, request: unknown) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error('缺少行窗口通道');
      return handler({}, request);
    },
  })
);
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
    expect(node.querySelector('[role="columnheader"]')?.textContent).toContain('阶段');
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
    const header = node.querySelector<HTMLElement>('[role="columnheader"]');
    expect(header?.style.width).toBe('208px');
    expect(header?.textContent).toContain('报价');
    await vi.waitFor(() =>
      expect(
        Array.from(node.querySelectorAll('.base-grid__cell[data-column-id="price"]')).map(el =>
          el.textContent?.trim()
        )
      ).toEqual(['8', '2'])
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
    expect(node.querySelector('[role="status"]')?.textContent).toMatch(/复核摘要.*筛选已失效/u);
    expect(node.querySelector('.base-table')?.textContent).toContain('还没有列');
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
    vi.spyOn(rendererPush, 'onRendererPluginPush').mockImplementation((_id, _channel, cb) => {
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
      { id: from.receipt.id, fieldId: 'link' },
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
