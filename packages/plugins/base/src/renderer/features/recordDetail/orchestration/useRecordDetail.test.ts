import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import type { JsonValue } from '@app/schemas';
import type { BaseRowChange, BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { computed, effectScope, ref, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  defaultGridMessageTranslate,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridGroupSection,
} from '../../grid';
import { groupedDetail } from '../../baseDocument/groupedDetail';
import type { BaseRecordDetailPreload } from '../definitions/recordDetailTypes';
import { useRecordDetail } from './useRecordDetail';

async function flushMicrotasks(turns = 16): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

function createDetailTestSource(initialRows: readonly BaseWindowRow[]) {
  const rows = initialRows.map(r => ({ ...r, cells: { ...r.cells } }));
  const listeners = new Set<(change: BaseRowChange) => void>();
  const readWindowCalls: { readonly columnIds: readonly string[]; readonly start: number }[] = [];

  const source: BaseRowWindowSource = {
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      readWindowCalls.push({ columnIds: [...req.columnIds], start });
      const ordered = req.sorts[0]?.direction === 'desc' ? [...rows].reverse() : rows;
      return {
        start,
        rows: ordered.slice(start, start + req.window.limit).map(r => {
          const projected: Record<string, JsonValue> = {};
          for (const id of req.columnIds) {
            projected[id] = r.cells[id] ?? null;
          }
          return { ...r, cells: projected };
        }),
        nextCursor: null,
      };
    },
    async count() {
      return rows.length;
    },
    async locate(q, rowId) {
      const ordered = q.sorts[0]?.direction === 'desc' ? [...rows].reverse() : rows;
      const idx = ordered.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
    },
    async readBacklinks(_cid, rowId) {
      if (rowId === 'r0') {
        return [
          { id: 'r2', fieldId: 'c_rel' },
          { id: 'ext_doc_row_9', fieldId: 'ext_field' },
        ];
      }
      return [];
    },
    subscribe(_cid, listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async writeCell(req) {
      const hit = rows.find(r => r.rowId === req.rowId);
      if (!hit) return { ok: false, code: 'not_found', message: 'not found' };
      if (hit.version !== req.expectedVersion) {
        return { ok: false, code: 'version_conflict', message: `行版本已变为 ${hit.version}。` };
      }
      hit.version += 1;
      hit.cells = { ...hit.cells, [req.columnId]: req.value };
      for (const fn of listeners) fn({ containerId: req.containerId, rowId: hit.rowId, version: hit.version });
      return {
        ok: true,
        result: { rowId: hit.rowId, columnId: req.columnId, version: hit.version },
      };
    },
  };

  return {
    source,
    rows,
    readWindowCalls,
    mutateExternally(rowId: string, columnId: string, value: JsonValue) {
      const hit = rows.find(r => r.rowId === rowId);
      if (!hit) return;
      hit.version += 1;
      hit.cells = { ...hit.cells, [columnId]: value };
      for (const fn of listeners) fn({ containerId: 'tbl_1', rowId: hit.rowId, version: hit.version });
    },
  };
}

describe('useRecordDetail', () => {
  const visibleColumns: readonly BaseGridColumn[] = [
    { id: 'c_title', label: '标题', type: 'text', width: 180 },
    { id: 'c_budget', label: '预算', type: 'number', width: 120 },
  ];
  const hiddenColumns: readonly BaseGridColumn[] = [
    { id: 'c_secret', label: '隐藏备注', type: 'text', width: 160 },
    { id: 'c_rel', label: '关联任务', type: 'relation', width: 180 },
  ];

  it('loads all columns including hidden ones, resolves backlinks, and navigates prev/next in current view sort order', async () => {
    const fixture = createDetailTestSource([
      {
        rowId: 'r0',
        version: 1,
        cells: { c_title: '首条记录', c_budget: 100, c_secret: '机密 A', c_rel: null },
        sources: { c_title: { kind: 'user' }, c_secret: { kind: 'run', runId: 'run_8' } },
      },
      {
        rowId: 'r1',
        version: 1,
        cells: { c_title: '第二条记录', c_budget: 200, c_secret: '机密 B', c_rel: null },
      },
      {
        rowId: 'r2',
        version: 1,
        cells: { c_title: '引用方任务', c_budget: 300, c_secret: '机密 C', c_rel: null },
      },
    ]);

    const rowIdRef = ref<string | null>('r0');
    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: 'tbl_1',
      columnIds: visibleColumns.map(c => c.id),
      sorts: [{ columnId: 'c_title', direction: 'desc' }],
    });

    const scope = effectScope();
    const detail = scope.run(() =>
      useRecordDetail({
        table: computed(() => tableRef.value),
        tableRows: computed(() => readRowsByQuery(tableRef.value.source)),
        rowId: computed(() => rowIdRef.value),
        columns: computed(() => visibleColumns),
        hiddenColumns: computed(() => hiddenColumns),
        titleColumnId: computed(() => 'c_title'),
        editorRegistry: computed(() => DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        translate: computed(() => defaultGridMessageTranslate),
        onSelectRow: next => {
          rowIdRef.value = next;
        },
      })
    );
    if (!detail) throw new Error('expected detail');

    await flushMicrotasks();

    // 确认请求了全部列（包含隐藏列 c_secret、c_rel）。
    expect(fixture.readWindowCalls[0]?.columnIds).toEqual(['c_title', 'c_budget', 'c_secret', 'c_rel']);
    expect(detail.record.value?.cells.c_secret).toBe('机密 A');
    expect(detail.record.value?.sources?.c_secret).toEqual({ kind: 'run', runId: 'run_8' });

    // 在降序视图里，r0 排在末尾（index=2, total=3）：只能上一条，不能下一条。
    expect(detail.nav.value).toEqual({ index: 2, total: 3, canPrev: true, canNext: false });

    // 反向引用：同表行 r2 解析出标题与字段名，未带来源目标的跨表行回退为原 ID 且不可跳转。
    expect(detail.backlinks.value).toEqual([
      {
        rowId: 'r2',
        fieldId: 'c_rel',
        fieldLabel: '关联任务',
        title: '引用方任务',
        inSameTable: true,
        navigable: true,
        staleSince: null,
      },
      {
        rowId: 'ext_doc_row_9',
        fieldId: 'ext_field',
        fieldLabel: 'ext_field',
        title: 'ext_doc_row_9',
        inSameTable: false,
        navigable: false,
        staleSince: null,
      },
    ]);

    // 点击“上一条”按降序视图顺序切到 r1（index=1）。
    expect(await detail.goPrev()).toBe(true);
    await flushMicrotasks();
    expect(rowIdRef.value).toBe('r1');
    expect(detail.record.value?.cells.c_title).toBe('第二条记录');
    expect(detail.nav.value).toEqual({ index: 1, total: 3, canPrev: true, canNext: true });

    scope.stop();
  });

  it('defers remote refreshes while editing and surfaces version_conflict without losing draft', async () => {
    const fixture = createDetailTestSource([
      {
        rowId: 'r0',
        version: 1,
        cells: { c_title: '初始标题', c_budget: 100, c_secret: '初始隐藏' },
      },
    ]);

    const rowIdRef = ref<string | null>('r0');
    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: 'tbl_1',
      columnIds: visibleColumns.map(c => c.id),
      sorts: [],
    });

    const scope = effectScope();
    const detail = scope.run(() =>
      useRecordDetail({
        table: computed(() => tableRef.value),
        tableRows: computed(() => readRowsByQuery(tableRef.value.source)),
        rowId: computed(() => rowIdRef.value),
        columns: computed(() => visibleColumns),
        hiddenColumns: computed(() => hiddenColumns),
        titleColumnId: computed(() => 'c_title'),
        editorRegistry: computed(() => DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        translate: computed(() => defaultGridMessageTranslate),
        onSelectRow: next => {
          rowIdRef.value = next;
        },
      })
    );
    if (!detail) throw new Error('expected detail');

    await flushMicrotasks();

    // 开始编辑隐藏列 c_secret。
    detail.editController.startEdit({ rowIndex: 0, column: hiddenColumns[0] });
    detail.editController.setDraft('我的隐藏草稿');

    // 另一页更新了同一行，编辑期间不得打断草稿。
    fixture.mutateExternally('r0', 'c_secret', '远端已提交');
    await flushMicrotasks();
    expect(detail.editController.session.value?.draft).toBe('我的隐藏草稿');

    // 提交触发 version_conflict 并保留后端原文与草稿。
    expect(await detail.editController.commitEdit()).toBe(false);
    expect(detail.editController.session.value?.draft).toBe('我的隐藏草稿');
    expect(detail.editController.session.value?.conflict?.message).toContain('行版本已变为');

    // 取消编辑后自动回放被推迟的刷新，看到远端最新值。
    detail.editController.cancelEdit();
    await flushMicrotasks();
    expect(detail.record.value?.cells.c_secret).toBe('远端已提交');
    scope.stop();
  });

  it('consumes a preloaded snapshot synchronously without entering loading state or re-reading', async () => {
    const fixture = createDetailTestSource([
      {
        rowId: 'r0',
        version: 2,
        cells: { c_title: '首帧即内容', c_budget: 500, c_secret: '隐藏值', c_rel: null },
      },
    ]);
    const locateSpy = vi.spyOn(fixture.source, 'locate');
    const countSpy = vi.spyOn(fixture.source, 'count');
    const preloadedRef = shallowRef<BaseRecordDetailPreload | null>({
      kind: 'loaded',
      token: 1,
      rowId: 'r0',
      result: {
        rowId: 'r0',
        row: fixture.rows[0],
        notFound: false,
        companions: { history: null, backlinks: null, taskNotes: null },
        nav: { index: 0, total: 1, canPrev: false, canNext: false },
      },
    });
    const rowIdRef = ref<string | null>('r0');
    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: 'tbl_1',
      columnIds: visibleColumns.map(c => c.id),
      sorts: [],
    });

    const scope = effectScope();
    const detail = scope.run(() =>
      useRecordDetail({
        table: computed(() => tableRef.value),
        tableRows: computed(() => readRowsByQuery(tableRef.value.source)),
        rowId: computed(() => rowIdRef.value),
        columns: computed(() => visibleColumns),
        hiddenColumns: computed(() => hiddenColumns),
        titleColumnId: computed(() => 'c_title'),
        editorRegistry: computed(() => DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        translate: computed(() => defaultGridMessageTranslate),
        preloaded: computed(() => preloadedRef.value),
        onSelectRow: next => {
          rowIdRef.value = next;
        },
      })
    );
    if (!detail) throw new Error('expected detail');

    // 挂载同步即拿到完整记录与已确认的位置，从未进入 loading。
    expect(detail.loading.value).toBe(false);
    expect(detail.record.value?.cells.c_title).toBe('首帧即内容');
    expect(detail.record.value?.cells.c_secret).toBe('隐藏值');
    expect(detail.nav.value).toEqual({ index: 0, total: 1, canPrev: false, canNext: false });
    expect(detail.navResolved.value).toBe(true);
    expect(locateSpy).not.toHaveBeenCalled();
    expect(countSpy).not.toHaveBeenCalled();
    expect(fixture.readWindowCalls).toHaveLength(0);

    scope.stop();
  });

  it('keeps navResolved false while loading and marks it true once a filtered-out record resolves via container fallback', async () => {
    let resolveLocate!: (idx: number | null) => void;
    const locatePromise = new Promise<number | null>(resolve => {
      resolveLocate = resolve;
    });
    const row: BaseWindowRow = {
      rowId: 'r_hidden',
      version: 1,
      cells: { c_title: '被筛选排除的记录', c_budget: 99, c_secret: '密', c_rel: null },
    };
    const source: BaseRowWindowSource = {
      async locate(q, id) {
        if (q.filter) return locatePromise;
        return id === row.rowId ? 0 : null;
      },
      async count() {
        return 3;
      },
      async readWindow() {
        return { start: 0, rows: [row], nextCursor: null };
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };
    const rowIdRef = ref<string | null>('r_hidden');
    const tableRef = ref<BaseGridTableSource>({
      source,
      containerId: 'tbl_1',
      columnIds: visibleColumns.map(c => c.id),
      filter: { kind: 'all', terms: [] },
      sorts: [],
    });

    const scope = effectScope();
    const detail = scope.run(() =>
      useRecordDetail({
        table: computed(() => tableRef.value),
        tableRows: computed(() => readRowsByQuery(tableRef.value.source)),
        rowId: computed(() => rowIdRef.value),
        columns: computed(() => visibleColumns),
        hiddenColumns: computed(() => hiddenColumns),
        titleColumnId: computed(() => 'c_title'),
        editorRegistry: computed(() => DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        translate: computed(() => defaultGridMessageTranslate),
        onSelectRow: next => {
          rowIdRef.value = next;
        },
      })
    );
    if (!detail) throw new Error('expected detail');

    // 读取中：navResolved 为 false，避免把“尚未读完”误报成“不在当前结果中”。
    expect(detail.loading.value).toBe(true);
    expect(detail.navResolved.value).toBe(false);

    resolveLocate(null);
    await flushMicrotasks();

    // 读完后经全表兜底拿回记录并确认不在当前视图结果中。
    expect(detail.loading.value).toBe(false);
    expect(detail.record.value?.rowId).toBe('r_hidden');
    expect(detail.nav.value).toEqual({ index: null, total: 3, canPrev: false, canNext: false });
    expect(detail.navResolved.value).toBe(true);
    scope.stop();
  });

  it('surfaces preloaded errors without swallowing them and keeps navResolved false', () => {
    const fixture = createDetailTestSource([]);
    const preloadedRef = shallowRef<BaseRecordDetailPreload | null>({
      kind: 'error',
      token: 1,
      rowId: 'r0',
      error: new Error('disk offline'),
    });
    const rowIdRef = ref<string | null>('r0');
    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: 'tbl_1',
      columnIds: visibleColumns.map(c => c.id),
      sorts: [],
    });

    const scope = effectScope();
    const detail = scope.run(() =>
      useRecordDetail({
        table: computed(() => tableRef.value),
        tableRows: computed(() => readRowsByQuery(tableRef.value.source)),
        rowId: computed(() => rowIdRef.value),
        columns: computed(() => visibleColumns),
        hiddenColumns: computed(() => hiddenColumns),
        titleColumnId: computed(() => 'c_title'),
        editorRegistry: computed(() => DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        translate: computed(() => defaultGridMessageTranslate),
        preloaded: computed(() => preloadedRef.value),
        onSelectRow: next => {
          rowIdRef.value = next;
        },
      })
    );
    if (!detail) throw new Error('expected detail');

    expect(detail.loading.value).toBe(false);
    expect(detail.loadError.value).toContain('disk offline');
    expect(detail.navResolved.value).toBe(false);
    expect(fixture.readWindowCalls).toHaveLength(0);
    scope.stop();
  });

  it('navigates across adjacent multi-select groups containing the same row without loading flicker', async () => {
    const groupRows: Readonly<Record<string, readonly BaseWindowRow[]>> = {
      tech: [
        { rowId: 'r1', version: 1, cells: { c_title: '科技单标签', c_budget: 10, c_secret: null, c_rel: null } },
        { rowId: 'r_shared', version: 1, cells: { c_title: '跨组双标签', c_budget: 20, c_secret: null, c_rel: null } },
      ],
      fin: [
        { rowId: 'r_shared', version: 1, cells: { c_title: '跨组双标签', c_budget: 20, c_secret: null, c_rel: null } },
        { rowId: 'r2', version: 1, cells: { c_title: '财经单标签', c_budget: 30, c_secret: null, c_rel: null } },
      ],
    };
    const sections: readonly GridGroupSection[] = [
      {
        groupIndex: 0,
        key: 'tech',
        keyId: 's:tech',
        count: 2,
        collapsed: false,
        headerFlatIndex: 0,
        firstDataFlatIndex: 1,
        endFlatIndex: 2,
        visibleDataCount: 2,
        dataStartIndex: 0,
      },
      {
        groupIndex: 1,
        key: 'fin',
        keyId: 's:fin',
        count: 2,
        collapsed: false,
        headerFlatIndex: 3,
        firstDataFlatIndex: 4,
        endFlatIndex: 5,
        visibleDataCount: 2,
        dataStartIndex: 2,
      },
    ];
    const baseSource: BaseRowWindowSource = {
      async locate(q, rowId) {
        const key = typeof q.group?.key === 'string' ? q.group.key : '';
        const list = groupRows[key] ?? [];
        const idx = list.findIndex(r => r.rowId === rowId);
        return idx >= 0 ? idx : null;
      },
      async count(q) {
        const key = typeof q.group?.key === 'string' ? q.group.key : '';
        return (groupRows[key] ?? []).length;
      },
      async readWindow(req) {
        const key = typeof req.group?.key === 'string' ? req.group.key : '';
        const start = req.window.kind === 'range' ? req.window.start : 0;
        const list = groupRows[key] ?? [];
        return { start, rows: list.slice(start, start + req.window.limit), nextCursor: null };
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };
    const activeCell = ref<{ rowId: string | null; rowIndex: number } | null>({
      rowId: 'r_shared',
      rowIndex: 2,
    });
    const grouped = groupedDetail(baseSource, { columnId: 'c_tags' }, sections, () => activeCell.value);
    const locateSpy = vi.spyOn(grouped, 'locate');

    const rowIdRef = ref<string | null>('r_shared');
    const tableRef = ref<BaseGridTableSource>({
      source: grouped,
      containerId: 'tbl_grouped',
      columnIds: visibleColumns.map(c => c.id),
      filter: { kind: 'all', terms: [] },
      sorts: [],
    });

    const scope = effectScope();
    const detail = scope.run(() =>
      useRecordDetail({
        table: computed(() => tableRef.value),
        tableRows: computed(() => readRowsByQuery(tableRef.value.source)),
        rowId: computed(() => rowIdRef.value),
        columns: computed(() => visibleColumns),
        hiddenColumns: computed(() => hiddenColumns),
        titleColumnId: computed(() => 'c_title'),
        editorRegistry: computed(() => DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        translate: computed(() => defaultGridMessageTranslate),
        onSelectRow: next => {
          // 模拟父层不重挂载，同一 rowId 保持不变。
          rowIdRef.value = next;
        },
      })
    );
    if (!detail) throw new Error('expected detail');

    await flushMicrotasks();
    expect(detail.nav.value).toEqual({ index: 1, total: 4, canPrev: true, canNext: true });
    expect(grouped.getCurrentGroupKeyId('r_shared')).toBe('s:tech');

    locateSpy.mockClear();
    expect(await detail.goNext()).toBe(true);
    // 同行跨组切换直接接纳预读结果，不进入 loading，不重发 locate。
    expect(detail.loading.value).toBe(false);
    expect(detail.nav.value).toEqual({ index: 2, total: 4, canPrev: true, canNext: true });
    expect(grouped.getCurrentGroupKeyId('r_shared')).toBe('s:fin');
    expect(locateSpy).not.toHaveBeenCalled();

    // 继续下一条应进入财经组的 r2，而不是卡在上一组。
    expect(await detail.goNext()).toBe(true);
    await flushMicrotasks();
    expect(rowIdRef.value).toBe('r2');
    expect(detail.nav.value).toEqual({ index: 3, total: 4, canPrev: true, canNext: false });

    // 退回上一条回到财经组 r_shared，再退回科技组 r_shared。
    expect(await detail.goPrev()).toBe(true);
    await flushMicrotasks();
    expect(rowIdRef.value).toBe('r_shared');
    expect(detail.nav.value).toEqual({ index: 2, total: 4, canPrev: true, canNext: true });

    expect(await detail.goPrev()).toBe(true);
    expect(detail.loading.value).toBe(false);
    expect(detail.nav.value).toEqual({ index: 1, total: 4, canPrev: true, canNext: true });
    expect(grouped.getCurrentGroupKeyId('r_shared')).toBe('s:tech');

    scope.stop();
  });

  it('reads grouped detail conflicts from the whole table after the row leaves its group', async () => {
    let rowVersion = 1;
    let group = 'A';
    let title = '原标题';
    const baseSource: BaseRowWindowSource = {
      async locate(q, rowId) {
        if (rowId !== 'r0') return null;
        if (q.group && q.group.key !== group) return null;
        return 0;
      },
      async count(q) {
        return q.group && q.group.key !== group ? 0 : 1;
      },
      async readWindow(req) {
        if (req.group && req.group.key !== group)
          return { start: 0, rows: [], nextCursor: null };
        return {
          start: 0,
          rows: [
            {
              rowId: 'r0',
              version: rowVersion,
              cells: { c_title: title, c_group: group },
            },
          ],
          nextCursor: null,
        };
      },
      subscribe() {
        return () => {};
      },
      async writeCell(req) {
        if (req.expectedVersion !== rowVersion)
          return { ok: false, code: 'version_conflict', message: `行版本已变为 ${rowVersion}。` };
        rowVersion += 1;
        if (req.columnId === 'c_title') title = String(req.value ?? '');
        if (req.columnId === 'c_group') group = String(req.value ?? '');
        return {
          ok: true,
          result: { rowId: req.rowId, columnId: req.columnId, version: rowVersion },
        };
      },
    };
    const sections: readonly GridGroupSection[] = [
      {
        groupIndex: 0,
        key: 'A',
        keyId: 's:A',
        count: 1,
        collapsed: false,
        headerFlatIndex: 0,
        firstDataFlatIndex: 1,
        endFlatIndex: 1,
        visibleDataCount: 1,
        dataStartIndex: 0,
      },
    ];
    const activeCell = ref<{ rowId: string | null; rowIndex: number } | null>({
      rowId: 'r0',
      rowIndex: 1,
    });
    const grouped = groupedDetail(
      baseSource,
      { columnId: 'c_group' },
      sections,
      () => activeCell.value
    );
    const rowIdRef = ref<string | null>('r0');
    const tableRef = ref<BaseGridTableSource>({
      source: grouped,
      containerId: 'tbl_group_conflict',
      columnIds: ['c_title', 'c_group'],
      sorts: [],
    });
    const scope = effectScope();
    const detail = scope.run(() =>
      useRecordDetail({
        table: computed(() => tableRef.value),
        tableRows: computed(() => readRowsByQuery(baseSource)),
        rowId: computed(() => rowIdRef.value),
        columns: computed(() => [
          { id: 'c_title', label: '标题', type: 'text', width: 180 },
          { id: 'c_group', label: '分组', type: 'text', width: 120 },
        ]),
        hiddenColumns: computed(() => []),
        titleColumnId: computed(() => 'c_title'),
        editorRegistry: computed(() => DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        translate: computed(() => defaultGridMessageTranslate),
        onSelectRow: next => {
          rowIdRef.value = next;
        },
      })
    );
    if (!detail) throw new Error('expected detail');
    await flushMicrotasks();
    expect(detail.record.value?.cells.c_title).toBe('原标题');

    detail.editController.startEdit({
      rowIndex: 0,
      column: { id: 'c_title', label: '标题', type: 'text', width: 180 },
    });
    detail.editController.setDraft('我的改稿');
    // 另一页把记录移出当前分组并写了新标题；本页编辑期间的实时刷新被推迟，提交时遇到版本冲突。
    group = 'B';
    title = '远端最新';
    rowVersion = 2;

    expect(await detail.editController.commitEdit()).toBe(false);
    expect(detail.editController.session.value?.conflict).toMatchObject({
      latestValue: '远端最新',
      latestVersion: 2,
      rowMissing: false,
    });
    expect(await detail.editController.resolveConflictUseMine()).toBe(true);
    expect(detail.editController.session.value).toBeNull();
    expect(rowVersion).toBe(3);
    expect(title).toBe('我的改稿');

    // 再次冲突选“用最新的”也保留远端真实值，不再误报记录已不存在。
    detail.editController.startEdit({
      rowIndex: 0,
      column: { id: 'c_title', label: '标题', type: 'text', width: 180 },
    });
    detail.editController.setDraft('第二次草稿');
    title = '第二次远端';
    rowVersion = 4;
    expect(await detail.editController.commitEdit()).toBe(false);
    expect(detail.editController.session.value?.conflict).toMatchObject({
      latestValue: '第二次远端',
      latestVersion: 4,
      rowMissing: false,
    });
    expect(detail.editController.resolveConflictUseLatest()).toBe(true);
    expect(detail.editController.session.value).toBeNull();
    expect(detail.record.value?.cells.c_title).toBe('第二次远端');
    scope.stop();
  });
});
