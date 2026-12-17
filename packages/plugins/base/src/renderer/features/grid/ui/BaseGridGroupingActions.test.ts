// @vitest-environment jsdom
import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource, BaseView, BaseWindowRow } from '@plugin/base/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import {
  aggregateDateGroupBuckets,
  buildGroupNewRowCells,
  clearRememberedCollapsedGroupKeys,
  formatGroupHeaderPresentation,
} from '../functions/gridGrouping';
import { clearTableUndoHistory } from '../orchestration/useTableUndoHistory';
import BaseGrid from './BaseGrid.vue';
import BaseGridViewToolbar from './BaseGridViewToolbar.vue';

const COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c_title', label: '标题', type: 'text', width: 160 },
  {
    id: 'c_status',
    label: '状态',
    type: 'status',
    width: 130,
    options: [
      { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
      { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
    ],
  },
  { id: 'c_date', label: '截止日期', type: 'date', width: 140 },
  { id: 'c_rel', label: '关联', type: 'relation', width: 140 },
];

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

function mockLayoutRects() {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(420);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(420);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    width: 900,
    height: 420,
    right: 900,
    bottom: 420,
    toJSON: () => ({}),
  });
}

function createInMemoryGroupedSource(initialRows: BaseWindowRow[], viewId: string) {
  let rows = [...initialRows];
  let seq = rows.length;
  const addedPayloads: Array<Readonly<Record<string, JsonValue>> | undefined> = [];

  const rowsInGroup = (colId: string, key: unknown) =>
    rows.filter(r => {
      const val = r.cells[colId] ?? null;
      return val === key;
    });

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId, expectedLayoutRevision: 1 },
    operations: {
      async addRow(req) {
        addedPayloads.push(req.cells);
        const rowId = `r_new_${++seq}`;
        const nextRow: BaseWindowRow = {
          rowId,
          version: 1,
          cells: { c_title: '', ...(req.cells ?? {}) },
        };
        rows = [...rows, nextRow];
        return { ok: true, result: { rowId, version: 1 } };
      },
      async deleteRow(req) {
        rows = rows.filter(r => r.rowId !== req.rowId);
        return { ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } };
      },
      async moveRow(req) {
        return { ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } };
      },
      async writeCells() {
        return { ok: true, result: [] };
      },
      async saveViewColumns() {
        return { ok: true, result: { viewId, revision: 2 } };
      },
    },
    async groups(_query, columnId) {
      const map = new Map<string, { key: string | null; count: number }>();
      for (const r of rows) {
        const raw = (r.cells[columnId] ?? null) as string | null;
        const id = raw === null ? 'null' : `s:${raw}`;
        const cur = map.get(id);
        if (cur) cur.count += 1;
        else map.set(id, { key: raw, count: 1 });
      }
      return {
        groups: Array.from(map.values()),
        version: { dataRevision: seq + 1, definitionRevision: 1, orderRevision: 1 },
      };
    },
    async readWindow(req) {
      const list = req.group ? rowsInGroup(req.group.columnId, req.group.key) : rows;
      return { start: 0, rows: list, nextCursor: null };
    },
    async count(query) {
      return query.group ? rowsInGroup(query.group.columnId, query.group.key).length : rows.length;
    },
    async locate(query, rowId) {
      const list = query.group ? rowsInGroup(query.group.columnId, query.group.key) : rows;
      const idx = list.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
    },
    subscribe: () => () => {},
    writeCell: async req => ({
      ok: true,
      result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
    }),
  };

  return { source, addedPayloads, getRows: () => rows };
}

describe('grouping enhancements: add row in group, remembered collapse state, and date granularity', () => {
  beforeEach(() => {
    clearRememberedCollapsedGroupKeys();
    clearTableUndoHistory('tbl_grp');
  });

  it('prefills new row values for status, relation, date day/week/month, and skips unavailable targets', () => {
    const statusCol = COLUMNS.find(c => c.id === 'c_status')!;
    const dateCol = COLUMNS.find(c => c.id === 'c_date')!;
    const relCol = COLUMNS.find(c => c.id === 'c_rel')!;

    expect(buildGroupNewRowCells(statusCol, 'st_doing')).toEqual({ c_status: 'st_doing' });
    expect(buildGroupNewRowCells(statusCol, null)).toEqual({ c_status: null });
    expect(buildGroupNewRowCells(relCol, { kind: 'record', id: 'rec_9' })).toEqual({
      c_rel: { kind: 'relation', targets: [{ kind: 'record', id: 'rec_9' }] },
    });
    expect(buildGroupNewRowCells(relCol, { kind: 'unavailable' })).toBeNull();
    // 文字组键已折叠大小写，新行写组名那份原文。
    const titleCol = COLUMNS.find(c => c.id === 'c_title')!;
    expect(buildGroupNewRowCells(titleCol, 'po-0001', undefined, 'PO-0001')).toEqual({
      c_title: 'PO-0001',
    });
    expect(buildGroupNewRowCells(dateCol, '2026-W50', 'week')).toEqual({ c_date: '2026-12-07' });
    expect(buildGroupNewRowCells(dateCol, '2026-12', 'month')).toEqual({ c_date: '2026-12-01' });

    const aggregatedWeek = aggregateDateGroupBuckets(
      [
        { key: '2026-12-01', count: 2 },
        { key: '2026-12-03', count: 1 },
        { key: '2026-12-08', count: 3 },
      ],
      dateCol,
      'week'
    );
    expect(aggregatedWeek).toHaveLength(2);
    expect(aggregatedWeek[0]).toMatchObject({ key: '2026-W49', count: 3 });
    expect(aggregatedWeek[0]?.subBuckets).toHaveLength(2);
    expect(formatGroupHeaderPresentation('2026-W49', dateCol, undefined, undefined, 'week').label).toBe(
      '2026 第 49 周（11-30 ~ 12-06）'
    );
    expect(formatGroupHeaderPresentation('2026-12', dateCol, undefined, undefined, 'month').label).toBe(
      '2026年12月'
    );
  });

  it('adds a row prefilled with the group value from the group header "+" button and remembers collapsed state per view', async () => {
    mockLayoutRects();
    const { source, addedPayloads, getRows } = createInMemoryGroupedSource(
      [
        { rowId: 'r0', version: 1, cells: { c_title: '任务 A', c_status: 'st_todo', c_date: '2026-12-01' } },
        { rowId: 'r1', version: 1, cells: { c_title: '任务 B', c_status: 'st_doing', c_date: '2026-12-02' } },
      ],
      'view_grid_1'
    );

    const visibleRef = ref(true);
    const viewIdRef = ref('view_grid_1');
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        visibleRef.value
          ? h(BaseGrid, {
              table: {
                source,
                containerId: 'tbl_grp',
                viewId: viewIdRef.value,
                columnIds: COLUMNS.map(c => c.id),
                groupColumnId: 'c_status',
              } satisfies BaseGridTableSource,
              columns: COLUMNS,
              groupColumnId: 'c_status',
            })
          : h('div', 'other-view'),
    });

    try {
      app.mount(host);
      await flushUi();

      // 1. 点击 st_doing 分组头上的“+”新建一行，带入 { c_status: 'st_doing' }。
      const addBtn = host.querySelector<HTMLButtonElement>('[data-group-add-key="s:st_doing"]');
      expect(addBtn).not.toBeNull();
      addBtn?.click();
      await flushUi();
      expect(addedPayloads).toEqual([{ c_status: 'st_doing' }]);
      expect(getRows()).toHaveLength(3);
      expect(
        host.querySelector('[data-group-key="s:st_doing"] [data-group-count]')?.textContent
      ).toContain('2');

      const titleCell = () => host.querySelector<HTMLElement>('[data-row-id="r1"][data-column-id="c_title"]');
      titleCell()?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await nextTick();
      const selectedIndex = Number(titleCell()?.dataset.rowIndex);
      expect(titleCell()?.dataset.selected).toBe('true');

      // 2. 折叠 st_todo 分组 -> 模拟切走再切回同一视图，折叠状态保持不变。
      host
        .querySelector<HTMLButtonElement>('[data-group-key="s:st_todo"] [data-group-toggle="true"]')
        ?.click();
      await flushUi();
      expect(
        host.querySelector('[data-group-key="s:st_todo"]')?.getAttribute('data-collapsed')
      ).toBe('true');
      expect(Number(titleCell()?.dataset.rowIndex)).toBe(selectedIndex - 1);
      for (const edge of ['top', 'right', 'bottom', 'left']) {
        expect(titleCell()?.getAttribute(`data-sel-${edge}`)).toBe('true');
      }
      expect(titleCell()?.querySelector('[data-fill-handle]')).not.toBeNull();

      visibleRef.value = false;
      await flushUi();
      visibleRef.value = true;
      await flushUi();
      expect(
        host.querySelector('[data-group-key="s:st_todo"]')?.getAttribute('data-collapsed')
      ).toBe('true');

      // 3. 切到另一视图 view_grid_2，其折叠状态与 view_grid_1 独立。
      viewIdRef.value = 'view_grid_2';
      await flushUi();
      expect(
        host.querySelector('[data-group-key="s:st_todo"]')?.getAttribute('data-collapsed')
      ).toBe('false');

      // 切回 view_grid_1，折叠记忆仍在。
      viewIdRef.value = 'view_grid_1';
      await flushUi();
      expect(
        host.querySelector('[data-group-key="s:st_todo"]')?.getAttribute('data-collapsed')
      ).toBe('true');
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('switches date grouping granularity between day, week, and month in toolbar and grid', async () => {
    mockLayoutRects();
    const { source } = createInMemoryGroupedSource(
      [
        { rowId: 'r0', version: 1, cells: { c_title: '周一任务', c_date: '2026-12-01' } },
        { rowId: 'r1', version: 1, cells: { c_title: '周三任务', c_date: '2026-12-03' } },
        { rowId: 'r2', version: 1, cells: { c_title: '下周任务', c_date: '2026-12-08' } },
        { rowId: 'r3', version: 1, cells: { c_title: '下月任务', c_date: '2027-01-05' } },
      ],
      'view_date_grp'
    );

    const groupRef = ref<BaseView['group']>({ columnId: 'c_date', dateUnit: 'day' });
    const grid = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h('div', [
          h(BaseGridViewToolbar, {
            columns: COLUMNS,
            group: groupRef.value,
            'onUpdate:group': (next: BaseView['group']) => {
              groupRef.value = next;
            },
            'onGroup:fold': (collapsed: boolean) => grid.value?.setAllGroupsCollapsed(collapsed),
          }),
          h(BaseGrid, {
            ref: grid,
            table: {
              source,
              containerId: 'tbl_grp',
              viewId: 'view_date_grp',
              columnIds: COLUMNS.map(c => c.id),
              groupColumnId: groupRef.value?.columnId,
              groupDateUnit: groupRef.value?.dateUnit,
            },
            columns: COLUMNS,
            groupColumnId: groupRef.value?.columnId,
            groupDateUnit: groupRef.value?.dateUnit,
          }),
        ]),
    });

    try {
      app.mount(host);
      await flushUi();

      // 按天：4 个独立日期组。
      expect(host.querySelectorAll('[data-group-header="true"]')).toHaveLength(4);
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="group"]')?.click();
      await flushUi();
      const unitTrigger = document.querySelector<HTMLElement>(
        '[data-group-unit="true"] [aria-haspopup]'
      );
      expect(unitTrigger).not.toBeNull();
      expect(unitTrigger?.textContent).toContain('按天');

      // 切换为“按周” -> 12-01 与 12-03 合并入同一周（共 3 组），且周内两行都可读到。
      unitTrigger?.click();
      await flushUi();
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="option"]'))
        .find(el => el.textContent?.trim() === '按周')
        ?.click();
      await flushUi();
      expect(groupRef.value).toEqual({ columnId: 'c_date', dateUnit: 'week' });
      expect(host.querySelectorAll('[data-group-header="true"]')).toHaveLength(3);
      expect(host.textContent).toContain('2026 第 49 周');
      expect(host.textContent).toContain('周一任务');
      expect(host.textContent).toContain('周三任务');

      // 切换为“按月” -> 2026年12月（3行）与 2027年1月（1行），共 2 组。
      unitTrigger?.click();
      await flushUi();
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="option"]'))
        .find(el => el.textContent?.trim() === '按月')
        ?.click();
      await flushUi();
      expect(groupRef.value).toEqual({ columnId: 'c_date', dateUnit: 'month' });
      expect(host.querySelectorAll('[data-group-header="true"]')).toHaveLength(2);
      expect(host.textContent).toContain('2026年12月');
      expect(host.textContent).toContain('2027年1月');

      // 全部折叠后只剩组头，全部展开后行都回来；再取消分组。
      const press = async (selector: string) => {
        document.querySelector<HTMLButtonElement>(selector)?.click();
        await flushUi();
      };
      await press('[data-group-collapse-all="true"]');
      expect(host.querySelectorAll('[data-collapsed="true"]')).toHaveLength(2);
      expect(host.textContent).not.toContain('周一任务');
      await press('[data-group-expand-all="true"]');
      expect(host.textContent).toContain('周一任务');
      await press('[data-group-clear="true"]');
      expect(groupRef.value).toBeNull();
      expect(host.querySelectorAll('[data-group-header="true"]')).toHaveLength(0);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});
