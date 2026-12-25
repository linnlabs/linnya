// @vitest-environment jsdom
import type { BaseGridOperations, BaseRowWindowSource, BaseView, BaseWindowRow } from '@plugin/base/shared';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { computed, createApp, effectScope, h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { lastNoticeAction, showNotice } from '../../../shared/testkit/workspaceNotifications';
import { defaultBoardTranslate } from '../../board/definitions/boardMessages';
import { useBoardRuntime } from '../../board/orchestration/useBoardRuntime';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { defaultGridMessageTranslate } from '../definitions/gridMessages';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import type { GridCellAddress, GridNormalizedBounds } from '../functions/gridSelection';
import { executeRecordRowAction } from '../functions/gridRecordAction';
import BaseGrid from '../ui/BaseGrid.vue';
import { useGridStructureOps } from './useGridStructureOps';
import { clearTableUndoHistory, useTableUndoHistory } from './useTableUndoHistory';

const statusColumn: BaseGridColumn = {
  id: 'status',
  label: '状态',
  type: 'status',
  width: 120,
  options: [
    { id: 'todo', name: '待办', category: 'todo' },
    { id: 'doing', name: '进行中', category: 'doing' },
  ],
};
const titleColumn: BaseGridColumn = { id: 'title', label: '标题', type: 'text', width: 180 };
const amountColumn: BaseGridColumn = { id: 'amount', label: '金额', type: 'number', width: 120 };

function makeOperations(options: {
  readonly rows: Set<string>;
  readonly added: Array<Parameters<BaseGridOperations['addRow']>[0]>;
  readonly deleted: string[];
  readonly nextId: () => string;
}): BaseGridOperations {
  return {
    async addRow(request) {
      options.added.push(request);
      const rowId = options.nextId();
      options.rows.add(rowId);
      return { ok: true, result: { rowId, version: 1 } };
    },
    async deleteRow(request) {
      options.deleted.push(request.rowId);
      options.rows.delete(request.rowId);
      return { ok: true, result: { rowId: request.rowId, version: request.expectedVersion + 1 } };
    },
    async moveRow(request) {
      return { ok: false, code: 'unsupported', message: request.rowId };
    },
    async writeCells() {
      return { ok: true, result: [] };
    },
    async saveViewColumns() {
      return { ok: false, code: 'invalid_value', message: 'unused' };
    },
  };
}

function makeSource(options: {
  readonly rows?: readonly BaseWindowRow[];
  readonly locate?: (rowId: string) => number | null;
} = {}) {
  const rowIds = new Set((options.rows ?? []).map(row => row.rowId));
  const added: Array<Parameters<BaseGridOperations['addRow']>[0]> = [];
  const deleted: string[] = [];
  let sequence = 0;
  const source: BaseRowWindowSource = {
    operations: makeOperations({
      rows: rowIds,
      added,
      deleted,
      nextId: () => `r_new_${++sequence}`,
    }),
    async readWindow(request) {
      const start = request.window.kind === 'range' ? request.window.start : 0;
      return {
        start,
        rows: (options.rows ?? []).slice(start, start + request.window.limit),
        nextCursor: null,
      };
    },
    async count() {
      return options.rows?.length ?? rowIds.size;
    },
    async locate(_query, rowId) {
      return options.locate ? options.locate(rowId) : (rowIds.has(rowId) ? 0 : null);
    },
    subscribe: () => () => {},
    async writeCell() {
      return { ok: false, code: 'invalid_value', message: 'unused' };
    },
  };
  return { source, added, deleted, rows: rowIds };
}

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 20));
  await nextTick();
}

describe('filter-aware new record entries', () => {
  it('table entry prefills hidden filter values, undoes in one step and opens a hidden row', async () => {
    const fixture = makeSource({ locate: () => null });
    const containerId = 'tbl_entry_grid';
    clearTableUndoHistory(containerId);
    const opened: string[] = [];
    const filter: BaseView['filter'] = {
      kind: 'all',
      terms: [
        { kind: 'equals', fieldId: 'status', value: 'todo' },
        { kind: 'contains', fieldId: 'title', value: '任务A' },
      ],
    };
    const sourceRef = ref(fixture.source);
    const containerRef = ref(containerId);
    const filterRef = ref<BaseView['filter'] | undefined>(filter);
    const table = computed<BaseGridTableSource>(() => ({
      source: sourceRef.value,
      containerId: containerRef.value,
      columnIds: ['title'],
      filter: filterRef.value,
      sorts: [],
      hiddenColumns: [statusColumn],
    }));
    const scope = effectScope();
    const history = scope.run(() =>
      useTableUndoHistory({ containerId: containerRef, source: sourceRef })
    )!;
    const ops = scope.run(() =>
      useGridStructureOps({
        table,
        source: sourceRef,
        containerId: containerRef,
        filter: filterRef,
        sorts: ref([]),
        rowCount: ref(0),
        resolvedColumns: computed(() => [titleColumn]),
        allColumnIds: computed(() => ['title']),
        hiddenColumns: computed(() => [statusColumn]),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        selectionBounds: computed<GridNormalizedBounds | null>(() => null),
        activeCell: computed<GridCellAddress | null>(() => null),
        getCachedRow: () => undefined,
        getLoadedRowRange: () => ({ first: 0, last: -1 }),
        refreshWindow: () => {},
        focusContent: () => {},
        focusRowById: async () => {},
        openRowDetail: rowId => opened.push(rowId),
        translate: ref(defaultGridMessageTranslate),
      })
    )!;
    try {
      expect(await ops.insertRowAfter(null)).toBe('r_new_1');
      expect(fixture.added[0]).toEqual({
        containerId,
        afterRowId: null,
        cells: { status: 'todo' },
      });
      expect(history.toolbarState.value.canUndo).toBe(true);
      expect(showNotice).toHaveBeenCalledWith(
        '新记录不符合当前筛选，未在此视图显示。',
        'info',
        expect.any(Object)
      );
      await lastNoticeAction().onClick();
      expect(opened).toEqual(['r_new_1']);

      await history.undo();
      expect(fixture.deleted).toEqual(['r_new_1']);
      expect(fixture.rows.has('r_new_1')).toBe(false);
    } finally {
      scope.stop();
      clearTableUndoHistory(containerId);
    }
  });

  it('group entry prefills group value over filter value, undoes in one step and opens a hidden row', async () => {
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
    const columns: readonly BaseGridColumn[] = [titleColumn, statusColumn];
    let rows: BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { title: '已有', status: 'doing' } },
    ];
    const added: Array<Parameters<BaseGridOperations['addRow']>[0]> = [];
    const source: BaseRowWindowSource = {
      layoutTarget: { viewId: 'view_group', expectedLayoutRevision: 1 },
      operations: {
        async addRow(request) {
          added.push(request);
          const rowId = 'r_new_1';
          rows = [
            ...rows,
            { rowId, version: 1, cells: { ...(request.cells ?? {}) } },
          ];
          return { ok: true, result: { rowId, version: 1 } };
        },
        async deleteRow(request) {
          rows = rows.filter(row => row.rowId !== request.rowId);
          return { ok: true, result: { rowId: request.rowId, version: request.expectedVersion + 1 } };
        },
        async moveRow(request) {
          return { ok: false, code: 'unsupported', message: request.rowId };
        },
        async writeCells() {
          return { ok: true, result: [] };
        },
        async saveViewColumns() {
          return { ok: false, code: 'invalid_value', message: 'unused' };
        },
      },
      async groups(_query, columnId) {
        const counts = new Map<string | null, number>();
        for (const row of rows) {
          const key = (row.cells[columnId] ?? null) as string | null;
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        return {
          groups: [...counts].map(([key, count]) => ({ key, count })),
          version: { dataRevision: rows.length + 1, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow(request) {
        const list = request.group
          ? rows.filter(row => (row.cells[request.group!.columnId] ?? null) === request.group!.key)
          : rows;
        return { start: 0, rows: list, nextCursor: null };
      },
      async count(query) {
        return query.group
          ? rows.filter(row => (row.cells[query.group!.columnId] ?? null) === query.group!.key)
              .length
          : rows.length;
      },
      async locate() {
        return null;
      },
      subscribe: () => () => {},
      async writeCell(request) {
        return {
          ok: true,
          result: { rowId: request.rowId, columnId: request.columnId, version: 2 },
        };
      },
    };
    const opened: string[] = [];
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_entry_group',
      columnIds: columns.map(column => column.id),
      groupColumnId: 'status',
      filter: {
        kind: 'all',
        terms: [
          { kind: 'equals', fieldId: 'status', value: 'todo' },
          { kind: 'contains', fieldId: 'title', value: '任务A' },
        ],
      },
    };
    clearTableUndoHistory(table.containerId);
    const host = document.createElement('div');
    document.body.appendChild(host);
    let gridHandle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: instance => {
            gridHandle = instance as InstanceType<typeof BaseGrid> | null;
          },
          table,
          columns,
          groupColumnId: 'status',
          onOpenRowDetail: (rowId: string) => opened.push(rowId),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key: string, fallback: string) => fallback,
    });
    app.mount(host);
    let mounted = true;
    try {
      await flushUi();
      host.querySelector<HTMLButtonElement>('[data-group-add-key="s:doing"]')?.click();
      await flushUi();
      expect(added).toEqual([
        {
          containerId: 'tbl_entry_group',
          afterRowId: 'r0',
          cells: { status: 'doing' },
        },
      ]);
      expect(showNotice).toHaveBeenCalledWith(
        '新记录不符合当前筛选，未在此视图显示。',
        'info',
        expect.any(Object)
      );
      await lastNoticeAction().onClick();
      expect(opened).toEqual(['r_new_1']);

      await gridHandle!.undo();
      expect(rows.map(row => row.rowId)).toEqual(['r0']);

      app.unmount();
      mounted = false;
      await lastNoticeAction().onClick();
      expect(opened).toEqual(['r_new_1']);
    } finally {
      if (mounted) app.unmount();
      host.remove();
      clearTableUndoHistory(table.containerId);
      vi.restoreAllMocks();
    }
  });

  it('board entry prefills lane value over filter value, undoes in one step and opens a hidden row', async () => {
    const fixture = makeSource({
      rows: [{ rowId: 'r0', version: 1, cells: { title: '卡片', status: 'todo', amount: 1 } }],
      locate: () => null,
    });
    const containerId = 'tbl_entry_board';
    clearTableUndoHistory(containerId);
    const opened: string[] = [];
    const columns: readonly BaseGridColumn[] = [titleColumn, statusColumn, amountColumn];
    const table: BaseGridTableSource = {
      source: {
        ...fixture.source,
        async groups() {
          return {
            groups: [
              { key: 'todo', count: 1 },
              { key: 'doing', count: 0 },
            ],
            version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
          };
        },
      },
      containerId,
      columnIds: columns.map(column => column.id),
      filter: {
        kind: 'all',
        terms: [
          { kind: 'equals', fieldId: 'status', value: 'todo' },
          { kind: 'equals', fieldId: 'amount', value: 7 },
        ],
      },
    };
    const tableRef = ref<BaseGridTableSource>(table);
    const scope = effectScope();
    const history = scope.run(() =>
      useTableUndoHistory({ containerId: ref(containerId), source: ref(table.source) })
    )!;
    const runtime = scope.run(() =>
      useBoardRuntime({
        table: computed(() => tableRef.value),
        columns: computed(() => columns),
        groupColumnId: computed(() => 'status'),
        cardColumnIds: computed(() => ['amount']),
        titleColumnId: computed(() => 'title'),
        prefetchEnabled: computed(() => false),
        translate: computed(() => defaultBoardTranslate),
        onOpenRecordDetail: rowId => opened.push(rowId),
      })
    )!;
    try {
      await vi.waitFor(() => expect(runtime.lanes.value.length).toBeGreaterThan(0));
      const lane = runtime.lanes.value.find(item => item.key === 'doing')!;
      const created = await runtime.createCardInLane({ lane, title: '新卡片' });
      expect(created?.rowId).toBe('r_new_1');
      expect(fixture.added[0]).toEqual({
        containerId,
        afterRowId: null,
        cells: { amount: 7, status: 'doing', title: '新卡片' },
      });
      expect(showNotice).toHaveBeenCalledWith(
        '新记录不符合当前筛选，未在此视图显示。',
        'info',
        expect.any(Object)
      );
      await lastNoticeAction().onClick();
      expect(opened).toEqual(['r_new_1']);

      await history.undo();
      expect(fixture.deleted).toEqual(['r_new_1']);
    } finally {
      scope.stop();
      clearTableUndoHistory(containerId);
    }
  });

  it('gallery card menu insertBelow prefills, undoes in one step and opens a hidden row', async () => {
    const fixture = makeSource({
      rows: [{ rowId: 'r0', version: 1, cells: { title: '画廊卡片', status: 'todo' } }],
      locate: () => null,
    });
    const containerId = 'tbl_entry_gallery';
    clearTableUndoHistory(containerId);
    const opened: string[] = [];
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId,
      columnIds: ['title'],
      hiddenColumns: [statusColumn],
      filter: {
        kind: 'all',
        terms: [
          { kind: 'equals', fieldId: 'status', value: 'todo' },
          { kind: 'contains', fieldId: 'title', value: '画廊' },
        ],
      },
    };
    const scope = effectScope();
    const history = scope.run(() =>
      useTableUndoHistory({ containerId: ref(containerId), source: ref(fixture.source) })
    )!;
    try {
      const result = await executeRecordRowAction({
        table,
        columns: [titleColumn],
        containerId,
        operations: fixture.source.operations,
        record: { rowId: 'r0', version: 1 },
        action: 'insertBelow',
        openRowDetail: rowId => opened.push(rowId),
        translate: defaultGridMessageTranslate,
      });
      expect(result).toEqual({ ok: true, createdRowId: 'r_new_1' });
      expect(fixture.added[0]).toEqual({
        containerId,
        afterRowId: 'r0',
        cells: { status: 'todo' },
      });
      expect(showNotice).toHaveBeenCalledWith(
        '新记录不符合当前筛选，未在此视图显示。',
        'info',
        expect.any(Object)
      );
      await lastNoticeAction().onClick();
      expect(opened).toEqual(['r_new_1']);

      await history.undo();
      expect(fixture.deleted).toEqual(['r_new_1']);
    } finally {
      scope.stop();
      clearTableUndoHistory(containerId);
    }
  });
});
