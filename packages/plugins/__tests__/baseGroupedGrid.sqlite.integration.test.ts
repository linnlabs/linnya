// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { createApp, h, shallowRef } from 'vue';
import { createPinia } from 'pinia';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { installGridIpcBridge } from './fixtures/baseGridIpc';
import { baseWorkspace } from './fixtures/baseProject';
import BaseGrid from '../base/src/renderer/features/grid/ui/BaseGrid.vue';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { readLayout } from '../base/src/backend/features/baseDocument/content';

const handlers = new Map<string, BackendPluginIpcHandler>();
beforeEach(() => installGridIpcBridge(handlers));
afterEach(() => vi.unstubAllGlobals());
vi.mock('@plugin/renderer/pluginPushClient', () => ({ onRendererPluginPush: () => () => {} }));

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
    kind: 'add',
    view: {
      id: viewId,
      name: '分组',
      type: 'grid',
      visibleColumns: [],
      rowHeight: 36,
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      group: null,
    },
  });
  function column(name: string, type: 'text' | 'multi_select' = 'text') {
    const result = changeColumn(p.db, p.projectId, {
      kind: 'create',
      viewId,
      type,
      name,
      options: type === 'multi_select' ? [{ name: '甲' }, { name: '乙' }] : undefined,
      containerId: p.tableId,
      expectedLayoutRevision: readLayout(p.db, p.tableId).revision,
    });
    assert(result.ok);
    return result.result.columnId;
  }
  const { createBaseRendererRowSource } = await import(
    '../base/src/renderer/features/rowWindowTransport'
  );
  function mount(group: string, title: string) {
    const source = createBaseRendererRowSource();
    app = createApp({
      setup: () => () =>
        h(BaseGrid, {
          ref: grid,
          clipboardWriter: async () => {},
          table: { source, containerId: p.tableId, columnIds: [title], groupColumnId: group },
          columns: [{ id: title, label: '标题', type: 'text', width: 160 }],
        }),
    }).use(createPinia());
    app.mount(node);
  }
  return {
    p,
    node,
    grid,
    column,
    mount,
    dispose() {
      app?.unmount();
      node.remove();
      handlers.clear();
      vi.restoreAllMocks();
      p.close();
    },
  };
}

it('pastes across cold group blocks without modifying records in another group', async () => {
  const { p, node, grid, column, mount, dispose } = await groupedGridScenario();
  try {
    const group = column('分组'),
      title = column('标题');
    const records = createSemanticRecordPort(p.db, p.projectId);
    const ids: string[] = [];
    // 入库顺序和屏幕组序相反，误用全表偏移时会写中合法但不属于选区的记录。
    for (let start = 0; start < 1200; start += 400) {
      const result = records.writeBatch(
        Array.from({ length: 400 }, (_, j) => {
          const i = start + j;
          return {
            kind: 'create' as const,
            containerId: p.tableId,
            expectedRevision: 0 as const,
            positionKey: String(i).padStart(6, '0'),
            cells: { [group]: { value: i < 600 ? 'B' : 'A' }, [title]: { value: 'old-' + i } },
          };
        })
      );
      assert(result.kind === 'written');
      ids.push(...result.receipts.map(row => row.id));
    }
    mount(group, title);
    await vi.waitFor(() =>
      expect(node.querySelector('[data-row-id="' + ids[600] + '"]')).toBeTruthy()
    );
    assert(grid.value);
    await grid.value.focusCellById(ids[600], title);
    expect(
      await grid.value.pasteClipboardData({
        text: Array.from({ length: 450 }, (_, i) => 'audit-' + i).join('\n'),
      })
    ).toBe(true);
    const mismatches = ids.filter(
      (id, i) =>
        records.read(id)?.values[title] !==
        (i >= 600 && i < 1050 ? 'audit-' + (i - 600) : 'old-' + i)
    );
    expect(mismatches).toHaveLength(0);
    expect((await grid.value.copySelection())?.text.split('\n').map(s => s.trimEnd())).toEqual(
      Array.from({ length: 450 }, (_, i) => 'audit-' + i)
    );
    expect(await grid.value.cutSelection()).toBe(true);
    const cleared = ids.map(id => records.read(id)?.values[title]);
    expect(cleared.slice(600, 1050).every(value => value == null)).toBe(true);
    expect(cleared.slice(0, 600)).toEqual(ids.slice(0, 600).map((_, i) => 'old-' + i));
    await grid.value.undo();
    expect(records.read(ids[1049])?.values[title]).toBe('audit-449');
    await grid.value.undo();
    expect(ids.filter((id, i) => records.read(id)?.values[title] !== 'old-' + i)).toHaveLength(0);
    await grid.value.focusCellById(ids[600], title);
    expect(await grid.value.pasteClipboardData({ text: '同组填充' })).toBe(true);
    expect(await grid.value.fillToCell(450, 0)).toBe(true);
    expect(
      ids.filter(
        (id, i) =>
          records.read(id)?.values[title] !== (i >= 600 && i < 1050 ? '同组填充' : 'old-' + i)
      )
    ).toHaveLength(0);
    await grid.value.undo();
    await grid.value.undo();
    expect(ids.filter((id, i) => records.read(id)?.values[title] !== 'old-' + i)).toHaveLength(0);

    const toggle = async (id: string, shiftKey: boolean) => {
      await grid.value?.focusCellById(id, title);
      const selector = '[data-row-select-checkbox][data-row-id="' + id + '"] input';
      await vi.waitFor(() => expect(node.querySelector(selector)).toBeTruthy());
      node
        .querySelector(selector)
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }));
    };
    await toggle(ids[600], false);
    await toggle(ids[1], true);
    // A 的 600 条、B 的前两条，跳过两组之间的组头。
    await vi.waitFor(() => expect(grid.value?.getCheckedRowCount()).toBe(602));
    expect(new Set(grid.value.getCheckedRowSelection().selectedIds)).toEqual(
      new Set([...ids.slice(600), ...ids.slice(0, 2)])
    );
  } finally {
    dispose();
  }
});

it('counts and edits a record with two group memberships exactly once', async () => {
  const { p, node, grid, column, mount, dispose } = await groupedGridScenario();
  try {
    const group = column('标签', 'multi_select'),
      title = column('标题');
    const opts = readLayout(p.db, p.tableId).columns.find(c => c.columnId === group)?.options;
    assert(opts?.length === 2);
    const records = createSemanticRecordPort(p.db, p.projectId);
    const row = records.write({
      kind: 'create',
      containerId: p.tableId,
      expectedRevision: 0,
      positionKey: 'a',
      cells: { [group]: { value: opts.map(o => o.id) }, [title]: { value: '原值' } },
    });
    assert(row.kind === 'written');
    mount(group, title);
    await vi.waitFor(() =>
      expect(
        node.querySelectorAll('[role=gridcell][data-row-id="' + row.receipt.id + '"]')
      ).toHaveLength(2)
    );
    assert(grid.value);
    expect(node.querySelector('[data-grid-record-count]')?.getAttribute('data-record-count')).toBe(
      '1'
    );
    grid.value.toggleSelectAllRows();
    expect(grid.value.getCheckedRowCount()).toBe(1);
    expect(await grid.value.batchSetCheckedColumnValues(title, '新值')).toBe(true);
    expect(records.read(row.receipt.id)).toMatchObject({
      revision: 2,
      values: { [title]: '新值' },
    });
  } finally {
    dispose();
  }
});
