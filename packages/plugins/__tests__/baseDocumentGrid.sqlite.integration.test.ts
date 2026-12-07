// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import * as workspace from '@plugin/renderer/workspaceRuntime';
import { baseProject } from './fixtures/baseProject';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { readBaseContent } from '../base/src/backend/features/baseDocument/content';
import { baseFileHandler } from '../base/src/renderer/features/baseDocument/fileHandler';
import BaseDocumentPage from '../base/src/renderer/features/baseDocument/BaseDocumentPage.vue';

const handlers = new Map<string, BackendPluginIpcHandler>();
vi.mock('@plugin/renderer/pluginIpcClient', () => ({
  invokeRendererPluginIpc: async (_plugin: string, channel: string, request: unknown) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error('缺少行窗口通道');
    return { success: true, data: await handler({}, request) };
  },
}));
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
      visibleColumns: [{ columnId: 'vendor', width: 185 }],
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
    expect(node.querySelector('[role="columnheader"]')?.textContent).toContain('供应商');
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
          where: [{ kind: 'equals', fieldId: 'stage', value: 'open' }],
          sort: { kind: 'field', fieldId: 'price', direction: 'desc' },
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
    const full = ['link', 'price', 'vendor', 'stage'].map(columnId => ({ columnId, width: 150 }));
    const saved = await saveViewColumns({
      containerId,
      viewId: null,
      expectedLayoutRevision: 1,
      visibleColumns: full,
    });
    if (!saved.ok) throw new Error(saved.message);
    const { viewId, revision } = saved.result;
    const selected = full.slice(1, 3);
    editLayout(p.db, p.projectId, containerId, revision, {
      kind: 'update',
      id: viewId,
      patch: { visibleColumns: selected },
    });
    const request = { containerId, viewId, expectedLayoutRevision: revision + 1 };
    expect(await saveViewColumns({ ...request, visibleColumns: full })).toMatchObject({
      ok: false,
      code: 'invalid_columns',
    });
    const visibleColumns = [
      { columnId: 'vendor', width: 173 },
      { columnId: 'price', width: 220 },
    ];
    expect(await saveViewColumns({ ...request, visibleColumns })).toMatchObject({
      ok: true,
      result: { viewId, revision: revision + 2 },
    });
    expect(await saveViewColumns({ ...request, visibleColumns: selected })).toMatchObject({
      ok: false,
      code: 'version_conflict',
    });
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
