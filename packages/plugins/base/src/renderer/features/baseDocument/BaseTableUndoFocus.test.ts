// @vitest-environment jsdom
import '../../shared/testkit/workspaceNotifications';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, effectScope, h, nextTick, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createDevGridFixture } from '../../dev/devGridAdapter';
import type { BaseGridColumn, BaseGridTableSource } from '../grid';
import BaseTable from './BaseTable.vue';
import { clearTableUndoHistory, useTableUndoHistory } from '../grid/orchestration/useTableUndoHistory';
import { readRowsByQuery } from '../rowWindowTransport/queryRowReader';

vi.mock('@app/localization', () => ({
  useLocalization: () => ({
    t: (message: unknown) =>
      typeof message === 'string'
        ? message
        : message && typeof message === 'object' && 'fallback' in message
          ? String((message as { readonly fallback: unknown }).fallback)
          : '',
  }),
}));

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

describe('BaseTable 工具条撤销后的焦点', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '名称', type: 'text', width: 200 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
  ];

  it('点工具条撤销后焦点回到表格内容区，紧接着按 Cmd+Z 能继续撤销上一步', async () => {
    const fixture = createDevGridFixture({
      rows: 3,
      columns: 2,
      delayMs: 0,
      containerId: 'tbl_table_toolbar_focus',
    });
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: fixture.columnIds,
      sorts: [],
    };
    const tableRows = readRowsByQuery(fixture.source);
    const containerId = shallowRef(fixture.containerId);
    const source = shallowRef(fixture.source);
    const historyScope = effectScope();
    const history = historyScope.run(() => useTableUndoHistory({ containerId, source }))!;
    const page = await fixture.source.readWindow({
      containerId: fixture.containerId,
      sorts: [],
      columnIds: ['c0'],
      window: { kind: 'range', start: 0, limit: 1 },
    });
    const row = page.rows[0]!;
    const first = await fixture.source.writeCell({
      containerId: fixture.containerId,
      rowId: row.rowId,
      columnId: 'c0',
      expectedVersion: row.version,
      value: '第一次修改',
    });
    if (!first.ok) throw new Error('first write failed');
    history.recordStep({
      kind: 'cellWrites',
      cells: [{
        rowId: row.rowId,
        columnId: 'c0',
        beforeValue: row.cells.c0 ?? null,
        afterValue: '第一次修改',
        baseVersion: row.version,
        version: first.result.version,
      }],
    });
    const second = await fixture.source.writeCell({
      containerId: fixture.containerId,
      rowId: row.rowId,
      columnId: 'c0',
      expectedVersion: first.result.version,
      value: '第二次修改',
    });
    if (!second.ok) throw new Error('second write failed');
    history.recordStep({
      kind: 'cellWrites',
      cells: [{
        rowId: row.rowId,
        columnId: 'c0',
        beforeValue: '第一次修改',
        afterValue: '第二次修改',
        baseVersion: first.result.version,
        version: second.result.version,
      }],
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const tableView = shallowRef<InstanceType<typeof BaseTable> | null>(null);
    const app = createApp({
      // 与表格页面一样，由外层接住页签和工具条上的按键。
      render: () =>
        h('section', { onKeydown: (event: KeyboardEvent) => tableView.value?.handleShortcut(event) }, [
          h(BaseTable, {
            ref: tableView,
            table,
            tableRows,
            columns,
            tableColumns: columns,
            emptyText: '空',
          }),
        ]),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });
    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
      app.mount(host);
      await flushUi();

      const cellText = () =>
        host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c0"]')?.textContent?.trim();
      expect(cellText()).toBe('第二次修改');
      const undoButton = host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="undo"]')!;
      expect(undoButton.disabled).toBe(false);
      undoButton.focus();
      undoButton.click();
      await flushUi();
      expect(cellText()).toBe('第一次修改');
      const viewport = host.querySelector<HTMLElement>('.base-grid__viewport')!;
      expect(viewport.contains(document.activeElement)).toBe(true);

      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })
      );
      await flushUi();
      expect(cellText()).toBe(row.cells.c0);

      // 焦点停在工具条的其他按钮上时，一次按键也只重做一步。
      const filterButton = host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]')!;
      filterButton.focus();
      filterButton.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, bubbles: true, cancelable: true })
      );
      await flushUi();
      expect(cellText()).toBe('第一次修改');
    } finally {
      app.unmount();
      host.remove();
      historyScope.stop();
      clearTableUndoHistory(fixture.containerId);
      vi.restoreAllMocks();
    }
  });
});
