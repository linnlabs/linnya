// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { JsonValue } from '@app/schemas';
import type {
  BaseCellWrite,
  BaseRowChange,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { createApp, h, nextTick, shallowRef, watch } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import { clearTableUndoHistory } from '../orchestration/useTableUndoHistory';
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import BaseGrid from './BaseGrid.vue';

const containerId = 'tbl_script';
const columns: readonly BaseGridColumn[] = [
  { id: 'title', label: '标题', type: 'text', width: 200 },
  { id: 'heat', label: '热度', type: 'number', width: 120 },
  { id: 'note', label: '备注', type: 'text', width: 200 },
];

/**
 * 按后端的规则保存一行；变更通知按页面的做法投递：编辑期间扣住，每行只留最后一版，编辑结束再放行。
 */
function createSharedRow() {
  const stored = {
    version: 1,
    cells: { title: '第一条', heat: 10, note: '旧备注' } as Record<string, JsonValue>,
  };
  const listeners = new Set<(change: BaseRowChange) => void>();
  const writes: BaseCellWrite[] = [];
  let holding = false;
  let held: BaseRowChange | null = null;
  function announce(): void {
    const change = { containerId, rowId: 'r0', version: stored.version };
    if (holding) held = change;
    else for (const listen of listeners) listen(change);
  }
  const source: BaseRowWindowSource = {
    async readWindow() {
      const row: BaseWindowRow = {
        rowId: 'r0',
        version: stored.version,
        cells: { ...stored.cells },
      };
      return { start: 0, rows: [row], nextCursor: null };
    },
    count: async () => 1,
    locate: async (_query, rowId) => (rowId === 'r0' ? 0 : null),
    subscribe(_id, listen) {
      listeners.add(listen);
      return () => listeners.delete(listen);
    },
    async writeCell(request) {
      writes.push(request);
      if (
        request.expectedVersion !== stored.version &&
        request.expectedValue !== stored.cells[request.columnId]
      )
        return { ok: false, code: 'version_conflict', message: '此记录已更改，请刷新后重试。' };
      stored.version += 1;
      stored.cells[request.columnId] = request.value;
      announce();
      return {
        ok: true,
        result: { rowId: 'r0', columnId: request.columnId, version: stored.version },
      };
    },
  };
  return {
    source,
    stored,
    writes,
    updateByScript(cells: Readonly<Record<string, JsonValue>>): void {
      stored.version += 1;
      Object.assign(stored.cells, cells);
      announce();
    },
    holdWhile(editing: boolean): void {
      holding = editing;
      if (editing || !held) return;
      const change = held;
      held = null;
      for (const listen of listeners) listen(change);
    },
  };
}

describe('BaseGrid 编辑期间同一行被自动更新', () => {
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900);
  });
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    vi.restoreAllMocks();
    clearTableUndoHistory(containerId);
  });

  async function openGrid() {
    const row = createSharedRow();
    const table: BaseGridTableSource = {
      source: row.source,
      containerId,
      columnIds: columns.map(column => column.id),
      sorts: [],
    };
    const grid = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      setup() {
        watch(
          () => Boolean(grid.value?.getEditSession()),
          editing => row.holdWhile(editing),
          { flush: 'sync' }
        );
        return () =>
          h(BaseGrid, {
            ref: grid,
            table,
            tableRows: readRowsByQuery(row.source),
            columns,
            editorRegistry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
          });
      },
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key: string, fallback: string) => fallback,
    });
    app.mount(host);
    cleanups.push(() => {
      app.unmount();
      host.remove();
    });
    const cell = (columnId: string) =>
      host.querySelector<HTMLElement>(`.base-grid__cell[data-column-id="${columnId}"]`);
    const text = (columnId: string) => cell(columnId)?.textContent?.trim();
    await vi.waitFor(() => expect(text('note')).toBe('旧备注'));

    async function typeNote(draft: string): Promise<HTMLInputElement | HTMLTextAreaElement> {
      cell('note')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await nextTick();
      const input = cell('note')!.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        'input, textarea'
      )!;
      input.value = draft;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      return input;
    }
    const submit = (input: HTMLElement) =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    const conflictPanel = () => document.body.querySelector<HTMLElement>('[data-conflict-panel]');
    return { ...row, grid, text, typeNote, submit, conflictPanel };
  }

  it('脚本只改了别的列：备注直接保存，不出现冲突面板，脚本的新值随后显示', async () => {
    const t = await openGrid();
    const input = await t.typeNote('我写的备注');
    t.updateByScript({ heat: 99 });
    // 编辑期间不打断输入，也不换掉屏幕上的旧值。
    expect(t.grid.value?.getEditSession()?.draft).toBe('我写的备注');
    expect(t.text('heat')).toBe('10');

    t.submit(input);
    await vi.waitFor(() => expect(t.text('heat')).toBe('99'));
    expect(t.conflictPanel()).toBeNull();
    expect(t.grid.value?.getEditSession()).toBeNull();
    expect(t.text('note')).toBe('我写的备注');
    expect(t.writes).toHaveLength(1);
    expect(t.stored.cells).toEqual({ title: '第一条', heat: 99, note: '我写的备注' });

    // 撤销只还原自己改的格。
    expect((await t.grid.value!.undo()).performed).toBe(true);
    await vi.waitFor(() => expect(t.text('note')).toBe('旧备注'));
    expect(t.stored.cells).toEqual({ title: '第一条', heat: 99, note: '旧备注' });
  });

  it('同一格被改过：仍请用户选择；用最新的之后，同一次更新改过的其他列也显示新值', async () => {
    const t = await openGrid();
    const input = await t.typeNote('我写的备注');
    t.updateByScript({ heat: 99, note: '别人写的备注' });

    t.submit(input);
    await vi.waitFor(() => expect(t.conflictPanel()).not.toBeNull());
    expect(t.stored.cells.note).toBe('别人写的备注');
    expect(t.grid.value?.getEditSession()?.draft).toBe('我写的备注');

    t.conflictPanel()!
      .querySelector<HTMLButtonElement>('[data-conflict-action="use-latest"]')!
      .click();
    await vi.waitFor(() => expect(t.text('heat')).toBe('99'));
    expect(t.conflictPanel()).toBeNull();
    expect(t.text('note')).toBe('别人写的备注');
    expect(t.stored.cells).toEqual({ title: '第一条', heat: 99, note: '别人写的备注' });
  });
});
