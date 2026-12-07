import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { computed, effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import { serializeGroupKey, type BaseGridColumn, type BaseGridTableSource } from '../../grid';
import { defaultBoardTranslate } from '../definitions/boardMessages';
import { useBoardRuntime } from './useBoardRuntime';

function createBoardSource(initialRows: readonly BaseWindowRow[], conflictRowId?: string) {
  let rows = initialRows.map(r => ({ ...r, cells: { ...r.cells } }));
  const writeCalls: { rowId: string; columnId: string; expectedVersion: number; value: JsonValue }[] =
    [];
  const moveRowsCalls: { rowIds: readonly string[]; afterRowId: string | null }[] = [];

  const source: BaseRowWindowSource = {
    async groups(_q, colId) {
      const counts = new Map<string | null, number>();
      for (const r of rows) {
        const key = typeof r.cells[colId] === 'string' ? (r.cells[colId] as string) : null;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return {
        groups: Array.from(counts.entries(), ([key, count]) => ({ key, count })),
        version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
      };
    },
    async readWindow(req) {
      const filtered = req.group
        ? rows.filter(r => (r.cells[req.group!.columnId] ?? null) === req.group!.key)
        : rows;
      const start = req.window.kind === 'range' ? req.window.start : 0;
      return {
        start,
        rows: filtered.slice(start, start + req.window.limit).map(r => ({ ...r })),
        nextCursor: null,
      };
    },
    async count(q) {
      return q.group
        ? rows.filter(r => (r.cells[q.group!.columnId] ?? null) === q.group!.key).length
        : rows.length;
    },
    async locate() {
      return 0;
    },
    subscribe() {
      return () => {};
    },
    async writeCell(req) {
      writeCalls.push({
        rowId: req.rowId,
        columnId: req.columnId,
        expectedVersion: req.expectedVersion,
        value: req.value,
      });
      if (req.rowId === conflictRowId) {
        return { ok: false, code: 'version_conflict', message: '行版本已变为 9。' };
      }
      const hit = rows.find(r => r.rowId === req.rowId);
      if (!hit) return { ok: false, code: 'not_found', message: 'not found' };
      hit.version += 1;
      hit.cells = { ...hit.cells, [req.columnId]: req.value };
      return { ok: true, result: { rowId: hit.rowId, columnId: req.columnId, version: hit.version } };
    },
    operations: {
      async addRow() {
        return { ok: false, code: 'unsupported', message: 'stub' };
      },
      async deleteRow() {
        return { ok: false, code: 'unsupported', message: 'stub' };
      },
      async moveRow() {
        return { ok: false, code: 'unsupported', message: 'stub' };
      },
      async writeCells() {
        return { ok: false, code: 'unsupported', message: 'stub', cells: [] };
      },
      async saveViewColumns() {
        return { ok: false, code: 'unsupported', message: 'stub' };
      },
      async moveRows(req) {
        moveRowsCalls.push({
          rowIds: req.rows.map(r => r.rowId),
          afterRowId: req.afterRowId,
        });
        const movingSet = new Set(req.rows.map(r => r.rowId));
        const moving = rows.filter(r => movingSet.has(r.rowId));
        const rest = rows.filter(r => !movingSet.has(r.rowId));
        if (req.afterRowId === null) {
          rows = [...moving, ...rest];
        } else {
          const pos = rest.findIndex(r => r.rowId === req.afterRowId);
          rest.splice(pos + 1, 0, ...moving);
          rows = rest;
        }
        return {
          ok: true,
          result: req.rows.map(r => ({ rowId: r.rowId, version: r.expectedVersion + 1 })),
        };
      },
    },
  };

  return { source, writeCalls, moveRowsCalls };
}

describe('useBoardRuntime', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 180 },
    {
      id: 'c2',
      label: '状态',
      type: 'status',
      width: 120,
      options: [
        { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
        { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
      ],
    },
    { id: 'c1', label: '预算', type: 'number', width: 110 },
  ];

  it('writes single cell on cross-lane move, returns card with notice on conflict, and uses moveRows for manual intra-lane reorder', async () => {
    const fixture = createBoardSource(
      [
        { rowId: 'r0', version: 1, cells: { c0: '卡片 A', c2: null, c1: 100 } },
        { rowId: 'r1', version: 2, cells: { c0: '卡片 B', c2: 'st_todo', c1: 200 } },
        { rowId: 'r2', version: 1, cells: { c0: '卡片 C', c2: 'st_todo', c1: 300 } },
      ],
      'r0'
    );

    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: 'tbl_b',
      columnIds: columns.map(c => c.id),
      sorts: [],
    });

    const scope = effectScope();
    const runtime = scope.run(() =>
      useBoardRuntime({
        table: computed(() => tableRef.value),
        columns: computed(() => columns),
        groupColumnId: computed(() => 'c2'),
        cardColumnIds: computed(() => ['c1']),
        prefetchEnabled: computed(() => false),
        translate: computed(() => defaultBoardTranslate),
      })
    );
    if (!runtime) throw new Error('expected runtime');

    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(runtime.lanes.value.map(l => [l.key, l.count])).toEqual([
      [null, 1],
      ['st_todo', 2],
      ['st_doing', 0],
    ]);

    const emptyKeyId = serializeGroupKey(null);
    const todoKeyId = serializeGroupKey('st_todo');
    const doingKeyId = serializeGroupKey('st_doing');

    runtime.syncLaneViewport(emptyKeyId, {
      visibleFirst: 0,
      visibleLast: 0,
      renderFirst: 0,
      renderLast: 0,
    });
    runtime.syncLaneViewport(todoKeyId, {
      visibleFirst: 0,
      visibleLast: 1,
      renderFirst: 0,
      renderLast: 1,
    });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    // 1. 跨列拖动遇 version_conflict：写回拒绝、卡片回到原列并显示冲突提示。
    const row0 = runtime.getLaneCard(emptyKeyId, 0)!;
    const conflictOk = await runtime.moveCardToLane({
      row: row0,
      sourceLaneKeyId: emptyKeyId,
      targetLaneKey: 'st_doing',
      targetLaneKeyId: doingKeyId,
    });
    expect(conflictOk).toBe(false);
    expect(runtime.notice.value).toContain('行版本已变为 9');
    expect(runtime.lanes.value[0].count).toBe(1);
    expect(runtime.lanes.value[2].count).toBe(0);

    // 2. 手动排序下同列拖动：调用 moveRows 把 r2 挪到 r1 前面（afterRowId=null）。
    const row2 = runtime.getLaneCard(todoKeyId, 1)!;
    const reordered = await runtime.reorderCardInLane({
      laneKeyId: todoKeyId,
      row: row2,
      targetIndex: 0,
      placement: 'before',
    });
    expect(reordered).toBe(true);
    expect(fixture.moveRowsCalls).toEqual([{ rowIds: ['r2'], afterRowId: null }]);

    // 3. 跨列拖动成功：把 r1 从 st_todo 移到 st_doing（走 writeCell，携带 expectedVersion）。
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const row1 = runtime.getLaneCard(todoKeyId, 1)!;
    const moved = await runtime.moveCardToLane({
      row: row1,
      sourceLaneKeyId: todoKeyId,
      targetLaneKey: 'st_doing',
      targetLaneKeyId: doingKeyId,
    });
    expect(moved).toBe(true);
    expect(fixture.writeCalls[fixture.writeCalls.length - 1]).toEqual({
      rowId: 'r1',
      columnId: 'c2',
      expectedVersion: 2,
      value: 'st_doing',
    });
    expect(runtime.lanes.value.map(l => l.count)).toEqual([1, 1, 1]);

    // 4. 开启排序后列内拖动被禁止并给出提示。
    tableRef.value = { ...tableRef.value, sorts: [{ columnId: 'c1', direction: 'desc' }] };
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(
      await runtime.reorderCardInLane({
        laneKeyId: todoKeyId,
        row: row2,
        targetIndex: 0,
        placement: 'before',
      })
    ).toBe(false);
    expect(runtime.notice.value).toContain('排序');

    scope.stop();
  });
});
