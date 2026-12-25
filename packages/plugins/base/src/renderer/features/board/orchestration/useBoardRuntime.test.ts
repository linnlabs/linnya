import type { JsonValue } from '@app/schemas';
import type { BaseRowChange, BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { computed, effectScope, nextTick, ref, shallowRef, watch } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import {
  serializeGroupKey,
  useTableUndoHistory,
  type BaseGridColumn,
  type BaseGridTableSource,
} from '../../grid';
import { defaultBoardTranslate } from '../definitions/boardMessages';
import { useBoardRuntime } from './useBoardRuntime';

function createBoardSource(
  initialRows: readonly BaseWindowRow[],
  options?: {
    readonly conflictRowId?: string;
    readonly withAtomicMoveBoardCard?: boolean;
    readonly failMoveBoardCard?: { readonly rowId: string; readonly code: string; readonly message: string };
    readonly failLocate?: boolean;
  }
) {
  let rows = initialRows.map(r => ({ ...r, cells: { ...r.cells } }));
  const writeCalls: { rowId: string; columnId: string; expectedVersion: number; value: JsonValue }[] =
    [];
  const moveRowsCalls: { rowIds: readonly string[]; afterRowId: string | null }[] = [];
  const moveBoardCardCalls: {
    rowId: string;
    columnId: string;
    expectedVersion: number;
    value: JsonValue;
    afterRowId: string | null;
  }[] = [];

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
    async locate(_query, rowId) {
      if (options?.failLocate) throw new Error('定位请求失败');
      const index = rows.findIndex(row => row.rowId === rowId);
      return index < 0 ? null : index;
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
      if (req.rowId === options?.conflictRowId) {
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
      ...(options?.withAtomicMoveBoardCard
        ? {
            async moveBoardCard(req) {
              moveBoardCardCalls.push({
                rowId: req.rowId,
                columnId: req.columnId,
                expectedVersion: req.expectedVersion,
                value: req.value,
                afterRowId: req.afterRowId,
              });
              if (options.failMoveBoardCard && req.rowId === options.failMoveBoardCard.rowId) {
                return {
                  ok: false,
                  code: options.failMoveBoardCard.code,
                  message: options.failMoveBoardCard.message,
                };
              }
              const idx = rows.findIndex(r => r.rowId === req.rowId);
              if (idx < 0) return { ok: false, code: 'not_found', message: 'not found' };
              const target = rows[idx];
              if (target.version !== req.expectedVersion) {
                return { ok: false, code: 'version_conflict', message: '行版本已变化。' };
              }
              const updated: BaseWindowRow = {
                ...target,
                version: target.version + 1,
                cells: { ...target.cells, [req.columnId]: req.value },
              };
              const rest = rows.filter(r => r.rowId !== req.rowId);
              if (req.afterRowId === null) {
                rows = [updated, ...rest];
              } else {
                const pos = rest.findIndex(r => r.rowId === req.afterRowId);
                if (pos < 0) {
                  return { ok: false, code: 'record_unavailable', message: '指定的前一行已不在这张表。' };
                }
                rest.splice(pos + 1, 0, updated);
                rows = rest;
              }
              return { ok: true, result: { rowId: updated.rowId, version: updated.version } };
            },
          }
        : {}),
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

  return { source, writeCalls, moveRowsCalls, moveBoardCardCalls, getRowOrder: () => rows.map(r => r.rowId) };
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
      { conflictRowId: 'r0' }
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
        titleColumnId: computed(() => 'c0'),
        prefetchEnabled: computed(() => false),
        translate: computed(() => defaultBoardTranslate),
      })
    );
    if (!runtime) throw new Error('expected runtime');

    await vi.waitFor(() => expect(runtime.lanes.value).not.toHaveLength(0));
    expect(runtime.lanes.value.map(l => [l.key, l.count])).toEqual([
      ['st_todo', 2],
      ['st_doing', 0],
      [null, 1],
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
    expect(runtime.notice.value).toContain('记录在移动前已被修改，卡片已回到原分组');
    expect(runtime.lanes.value[2].count).toBe(1);
    expect(runtime.lanes.value[1].count).toBe(0);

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

  it('uses atomic operations.moveBoardCard once for manual cross-lane placement and rolls back cleanly with notice on failure', async () => {
    const fixture = createBoardSource(
      [
        { rowId: 'r0', version: 1, cells: { c0: '卡片 0', c2: 'st_todo', c1: 100 } },
        { rowId: 'r1', version: 2, cells: { c0: '卡片 1', c2: 'st_todo', c1: 200 } },
        { rowId: 'r2', version: 3, cells: { c0: '卡片 2', c2: 'st_doing', c1: 300 } },
        { rowId: 'r3', version: 4, cells: { c0: '卡片 3', c2: 'st_doing', c1: 400 } },
      ],
      {
        withAtomicMoveBoardCard: true,
        failMoveBoardCard: {
          rowId: 'r1',
          code: 'position_unavailable',
          message: '相邻记录的位置键没有间隙，无法在这里插入。',
        },
      }
    );

    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: 'tbl_atomic',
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
        titleColumnId: computed(() => 'c0'),
        prefetchEnabled: computed(() => false),
        translate: computed(() => defaultBoardTranslate),
      })
    );
    if (!runtime) throw new Error('expected runtime');

    const todoKeyId = serializeGroupKey('st_todo');
    const doingKeyId = serializeGroupKey('st_doing');

    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    runtime.syncLaneViewport(todoKeyId, {
      visibleFirst: 0,
      visibleLast: 1,
      renderFirst: 0,
      renderLast: 1,
    });
    runtime.syncLaneViewport(doingKeyId, {
      visibleFirst: 0,
      visibleLast: 1,
      renderFirst: 0,
      renderLast: 1,
    });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    // 1. 失败场景：r1 拖到 st_doing 的 r2 之后，原子接口拒绝，整张卡停留在原列原位并弹出提示，且未发 writeCell 或 moveRows。
    const row1 = runtime.getLaneCard(todoKeyId, 1)!;
    const failed = await runtime.moveCardToLane({
      row: row1,
      sourceLaneKeyId: todoKeyId,
      targetLaneKey: 'st_doing',
      targetLaneKeyId: doingKeyId,
      targetIndex: 0,
      placement: 'after',
    });
    expect(failed).toBe(false);
    expect(fixture.writeCalls).toHaveLength(0);
    expect(fixture.moveRowsCalls).toHaveLength(0);
    expect(fixture.moveBoardCardCalls).toEqual([
      {
        rowId: 'r1',
        columnId: 'c2',
        expectedVersion: 2,
        value: 'st_doing',
        afterRowId: 'r2',
      },
    ]);
    expect(runtime.notice.value).toContain('位置键没有间隙');
    expect(fixture.getRowOrder()).toEqual(['r0', 'r1', 'r2', 'r3']);
    expect(runtime.lanes.value.map(l => l.count)).toEqual([2, 2, 0]);

    // 2. 成功场景：r0 拖到 st_doing 的 r2 之后，一次 moveBoardCard 同时改值并落到 r2 与 r3 之间。
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const row0 = runtime.getLaneCard(todoKeyId, 0)!;
    const ok = await runtime.moveCardToLane({
      row: row0,
      sourceLaneKeyId: todoKeyId,
      targetLaneKey: 'st_doing',
      targetLaneKeyId: doingKeyId,
      targetIndex: 0,
      placement: 'after',
    });
    expect(ok).toBe(true);
    expect(fixture.writeCalls).toHaveLength(0);
    expect(fixture.moveRowsCalls).toHaveLength(0);
    expect(fixture.moveBoardCardCalls[1]).toEqual({
      rowId: 'r0',
      columnId: 'c2',
      expectedVersion: 1,
      value: 'st_doing',
      afterRowId: 'r2',
    });
    expect(fixture.getRowOrder()).toEqual(['r1', 'r2', 'r0', 'r3']);
    expect(runtime.lanes.value.map(l => l.count)).toEqual([1, 3, 0]);

    // 3. 视图存在排序时：跨列改值不要求落位，只调 writeCell。
    tableRef.value = { ...tableRef.value, sorts: [{ columnId: 'c1', direction: 'asc' }] };
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const row1Reloaded = runtime.getLaneCard(todoKeyId, 0)!;
    const sortedOk = await runtime.moveCardToLane({
      row: row1Reloaded,
      sourceLaneKeyId: todoKeyId,
      targetLaneKey: 'st_doing',
      targetLaneKeyId: doingKeyId,
    });
    expect(sortedOk).toBe(true);
    expect(fixture.writeCalls).toHaveLength(1);
    expect(fixture.moveBoardCardCalls).toHaveLength(2);

    scope.stop();
  });

  it('refreshes once per batch of row changes, and not at all once a new query, a move or leaving the board has covered them', async () => {
    const fixture = createBoardSource(
      [
        { rowId: 'a', version: 1, cells: { c0: 'A', c2: 'st_todo' } },
        { rowId: 'b', version: 1, cells: { c0: 'B', c2: 'st_doing' } },
      ],
      { withAtomicMoveBoardCard: true }
    );
    let requests = 0;
    const listeners = new Set<(change: BaseRowChange) => void>();
    const source: BaseRowWindowSource = {
      ...fixture.source,
      async groups(query, columnId) {
        requests += 1;
        return fixture.source.groups!(query, columnId);
      },
      subscribe(_id, listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const table = shallowRef<BaseGridTableSource>({
      source,
      containerId: 'tbl_live',
      columnIds: columns.map(c => c.id),
      sorts: [],
    });
    const scope = effectScope();
    const runtime = scope.run(() =>
      useBoardRuntime({
        table: computed(() => table.value),
        columns: computed(() => columns),
        groupColumnId: computed(() => 'c2'),
        cardColumnIds: computed(() => []),
        titleColumnId: computed(() => 'c0'),
        prefetchEnabled: computed(() => false),
        translate: computed(() => defaultBoardTranslate),
      })
    );
    if (!runtime) throw new Error('expected runtime');
    const notify = () => {
      for (const rowId of ['a', 'b', 'a'])
        for (const listener of listeners) listener({ containerId: 'tbl_live', rowId, version: 2 });
    };
    /** 执行一段操作，等画面停下来后返回这段时间发出的分组请求数。 */
    const requestsDuring = async (act: () => unknown) => {
      requests = 0;
      await act();
      await new Promise(resolve => setTimeout(resolve, 60));
      return requests;
    };
    const todo = serializeGroupKey('st_todo');
    const doing = serializeGroupKey('st_doing');
    const titlesIn = (keyId: string) => {
      const count = runtime.lanes.value.find(lane => lane.keyId === keyId)?.count ?? 0;
      return Array.from({ length: count }, (_, i) => runtime.getLaneCard(keyId, i)?.cells.c0);
    };
    await vi.waitFor(() => expect(titlesIn(todo)).toEqual(['A']));

    expect(await requestsDuring(notify)).toBe(1);
    expect(
      await requestsDuring(() => {
        notify();
        table.value = { ...table.value, sorts: [{ columnId: 'c0', direction: 'asc' }] };
      })
    ).toBe(1);

    table.value = { ...table.value, sorts: [] };
    await requestsDuring(() => {});
    // 行变更刚到就放下卡片：只在写入完成后刷新一次，卡片停在新位置。
    expect(
      await requestsDuring(() => {
        const row = runtime.getLaneCard(todo, 0);
        if (!row) throw new Error('expected card');
        notify();
        return runtime.moveCardToLane({
          row,
          sourceLaneKeyId: todo,
          sourceIndex: 0,
          targetLaneKey: 'st_doing',
          targetLaneKeyId: doing,
        });
      })
    ).toBe(1);
    expect([titlesIn(todo), titlesIn(doing)]).toEqual([[], ['A', 'B']]);

    expect(
      await requestsDuring(() => {
        notify();
        scope.stop();
      })
    ).toBe(0);
  });

  it('shows changes that arrive while the board settles after a move, and holds the dropped card through a refresh already under way', async () => {
    const fixture = createBoardSource(
      [
        { rowId: 'a', version: 1, cells: { c0: 'A', c2: 'st_todo' } },
        { rowId: 'b', version: 1, cells: { c0: 'B', c2: 'st_doing' } },
      ],
      { withAtomicMoveBoardCard: true }
    );
    const { groups } = fixture.source;
    const { moveBoardCard } = fixture.source.operations ?? {};
    if (!groups || !moveBoardCard || !fixture.source.operations) throw new Error('expected ports');
    const listeners = new Set<(change: BaseRowChange) => void>();
    let requests = 0;
    // 读到数据后停在返回途中，等用例放行：这之后提交的变更不在这次结果里。
    const gates: (() => void)[] = [];
    let hold = false;
    const pause = () => (hold ? new Promise<void>(resolve => gates.push(resolve)) : Promise.resolve());
    const release = () => {
      hold = false;
      for (const open of gates.splice(0)) open();
    };
    let saved: (() => void) | undefined;
    const source: BaseRowWindowSource = {
      ...fixture.source,
      async groups(query, columnId) {
        requests += 1;
        return groups(query, columnId);
      },
      async readWindow(request) {
        const page = await fixture.source.readWindow(request);
        await pause();
        return page;
      },
      subscribe(_id, listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      operations: {
        ...fixture.source.operations,
        async moveBoardCard(request) {
          await new Promise<void>(resolve => {
            saved = resolve;
          });
          return moveBoardCard(request);
        },
      },
    };
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_settle',
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const scope = effectScope();
    const runtime = scope.run(() =>
      useBoardRuntime({
        table: computed(() => table),
        columns: computed(() => columns),
        groupColumnId: computed(() => 'c2'),
        cardColumnIds: computed(() => []),
        titleColumnId: computed(() => 'c0'),
        prefetchEnabled: computed(() => false),
        translate: computed(() => defaultBoardTranslate),
      })
    );
    if (!runtime) throw new Error('expected runtime');
    const todo = serializeGroupKey('st_todo');
    const doing = serializeGroupKey('st_doing');
    const titlesIn = (keyId: string) => {
      const count = runtime.lanes.value.find(lane => lane.keyId === keyId)?.count ?? 0;
      return Array.from({ length: count }, (_, i) => runtime.getLaneCard(keyId, i)?.cells.c0);
    };
    const board = () => [titlesIn(todo), titlesIn(doing)];
    const settle = () => new Promise(resolve => setTimeout(resolve, 60));
    /** 别人改了 b 的标题。 */
    const renameByOthers = async (version: number, title: string) => {
      await fixture.source.writeCell({
        containerId: 'tbl_settle',
        rowId: 'b',
        columnId: 'c0',
        expectedVersion: version,
        value: title,
      });
      for (const listener of listeners) listener({ containerId: 'tbl_settle', rowId: 'b', version: version + 1 });
    };
    await vi.waitFor(() => expect(board()).toEqual([['A'], ['B']]));
    for (const keyId of [todo, doing])
      runtime.syncLaneViewport(keyId, { visibleFirst: 0, visibleLast: 1, renderFirst: 0, renderLast: 1 });

    // 别人的变更引起的刷新已在途中，这时放下卡片：旧结果返回也不能把卡片送回原处。
    hold = true;
    await renameByOthers(1, 'B1');
    await vi.waitFor(() => expect(gates.length).toBeGreaterThan(0));
    const row = runtime.getLaneCard(todo, 0);
    if (!row) throw new Error('expected card');
    const moving = runtime.moveCardToLane({
      row,
      sourceLaneKeyId: todo,
      sourceIndex: 0,
      targetLaneKey: 'st_doing',
      targetLaneKeyId: doing,
      targetIndex: 0,
      placement: 'after',
    });
    release();
    await settle();
    expect(board()).toEqual([[], ['B', 'A']]);

    // 写入完成，收尾刷新读完后别人又改了一次：先换上收尾的结果，再补一次刷新显示新标题。
    requests = 0;
    hold = true;
    if (!saved) throw new Error('expected save');
    saved();
    await vi.waitFor(() => expect(gates.length).toBeGreaterThan(0));
    await renameByOthers(2, 'B2');
    release();
    expect(await moving).toBe(true);
    await settle();
    expect(board()).toEqual([[], ['B2', 'A']]);
    expect(requests).toBe(2);
    scope.stop();
  });

  it('does not query again when a card is saved after leaving the board', async () => {
    const fixture = createBoardSource([{ rowId: 'a', version: 1, cells: { c0: 'A', c2: 'st_todo' } }], {
      withAtomicMoveBoardCard: true,
    });
    const groups = vi.spyOn(fixture.source, 'groups');
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: 'tbl_leave',
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const scope = effectScope();
    const runtime = scope.run(() =>
      useBoardRuntime({
        table: computed(() => table),
        columns: computed(() => columns),
        groupColumnId: computed(() => 'c2'),
        cardColumnIds: computed(() => []),
        titleColumnId: computed(() => 'c0'),
        prefetchEnabled: computed(() => false),
        translate: computed(() => defaultBoardTranslate),
      })
    );
    if (!runtime) throw new Error('expected runtime');
    const todo = serializeGroupKey('st_todo');
    const row = await vi.waitFor(() => {
      const card = runtime.getLaneCard(todo, 0);
      if (!card) throw new Error('expected card');
      return card;
    });
    groups.mockClear();
    const saving = runtime.moveCardToLane({
      row,
      sourceLaneKeyId: todo,
      sourceIndex: 0,
      targetLaneKey: 'st_doing',
      targetLaneKeyId: serializeGroupKey('st_doing'),
    });
    scope.stop();
    expect(await saving).toBe(true);
    expect(fixture.moveBoardCardCalls).toHaveLength(1);
    expect(groups).not.toHaveBeenCalled();
  });

  it('keeps every loaded card on screen while a dropped card is being saved, and puts it back when saving fails', async () => {
    const todoKeyId = serializeGroupKey('st_todo');
    const doingKeyId = serializeGroupKey('st_doing');
    const fixture = createBoardSource(
      [
        { rowId: 'a', version: 1, cells: { c0: 'A', c2: 'st_todo' } },
        { rowId: 'b', version: 1, cells: { c0: 'B', c2: 'st_todo' } },
        { rowId: 'x', version: 1, cells: { c0: 'X', c2: 'st_doing' } },
      ],
      {
        withAtomicMoveBoardCard: true,
        failMoveBoardCard: { rowId: 'b', code: 'forbidden', message: '没有权限' },
      }
    );
    // 读取要等一会儿才返回，期间界面读到的内容就是用户看到的画面。
    const slowSource: BaseRowWindowSource = {
      ...fixture.source,
      async readWindow(request) {
        await new Promise(resolve => setTimeout(resolve, 5));
        return fixture.source.readWindow(request);
      },
    };
    const table: BaseGridTableSource = {
      source: slowSource,
      containerId: 'tbl_slow',
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const scope = effectScope();
    const runtime = scope.run(() =>
      useBoardRuntime({
        table: computed(() => table),
        columns: computed(() => columns),
        groupColumnId: computed(() => 'c2'),
        cardColumnIds: computed(() => []),
        titleColumnId: computed(() => 'c0'),
        prefetchEnabled: computed(() => false),
        translate: computed(() => defaultBoardTranslate),
      })
    );
    if (!runtime) throw new Error('expected runtime');
    const cardsIn = (keyId: string) => {
      const count = runtime.lanes.value.find(lane => lane.keyId === keyId)?.count ?? 0;
      return Array.from({ length: count }, (_, i) => runtime.getLaneCard(keyId, i)?.rowId);
    };
    const board = () => `${cardsIn(todoKeyId).join()}|${cardsIn(doingKeyId).join()}`;

    await vi.waitFor(() => expect(runtime.lanes.value.length).toBe(3));
    for (const keyId of [todoKeyId, doingKeyId]) {
      runtime.syncLaneViewport(keyId, {
        visibleFirst: 0,
        visibleLast: 5,
        renderFirst: 0,
        renderLast: 5,
      });
    }
    await vi.waitFor(() => expect(board()).toBe('a,b|x'));

    // 与界面同一批次读取：每一项就是一次重绘的画面，空位表示加载占位。
    const seen: string[] = [];
    const stopWatching = scope.run(() =>
      watch([runtime.lanes, runtime.revision], () => seen.push(board()))
    );
    const drop = (rowId: string, sourceIndex: number) => {
      const row = runtime.getLaneCard(todoKeyId, sourceIndex);
      if (row?.rowId !== rowId) throw new Error(`expected ${rowId}`);
      return runtime.moveCardToLane({
        row,
        sourceLaneKeyId: todoKeyId,
        sourceIndex,
        targetLaneKey: 'st_doing',
        targetLaneKeyId: doingKeyId,
        targetIndex: 0,
        placement: 'after',
      });
    };

    const saving = drop('a', 0);
    await Promise.resolve();
    expect(board()).toBe('b|x,a');
    expect(await saving).toBe(true);
    expect(new Set(seen)).toEqual(new Set(['b|x,a']));

    seen.length = 0;
    expect(await drop('b', 0)).toBe(false);
    await nextTick();
    expect(board()).toBe('b|x,a');
    expect(runtime.notice.value).toContain('没有权限');
    expect(seen.every(frame => ['|x,b,a', 'b|x,a'].includes(frame))).toBe(true);

    stopWatching?.();
    scope.stop();
  });

  async function createUndoHarness(
    containerId: string,
    initialRows: readonly BaseWindowRow[],
    options?: { readonly failLocate?: boolean }
  ) {
    const fixture = createBoardSource(initialRows, {
      withAtomicMoveBoardCard: true,
      ...options,
    });
    const table = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    });
    const containerIdRef = ref(containerId);
    const sourceRef = ref(fixture.source);
    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId: containerIdRef, source: sourceRef }))!;
    const runtime = scope.run(() =>
      useBoardRuntime({
        table: computed(() => table.value),
        columns: computed(() => columns),
        groupColumnId: computed(() => 'c2'),
        cardColumnIds: computed(() => []),
        titleColumnId: computed(() => 'c0'),
        prefetchEnabled: computed(() => false),
        translate: computed(() => defaultBoardTranslate),
        onRecordUndoStep: step => history.recordStep(step),
      })
    )!;
    await vi.waitFor(() => expect(runtime.lanes.value.length).toBe(3));
    for (const lane of runtime.lanes.value) {
      if (lane.count === 0) continue;
      runtime.syncLaneViewport(lane.keyId, {
        visibleFirst: 0,
        visibleLast: lane.count - 1,
        renderFirst: 0,
        renderLast: lane.count - 1,
      });
    }
    await vi.waitFor(() => {
      for (const lane of runtime.lanes.value) {
        if (lane.count === 0) continue;
        expect(runtime.getLaneCard(lane.keyId, 0)?.rowId).toBeTruthy();
      }
    });
    return { fixture, runtime, history, scope };
  }

  it('撤销跨泳道与同泳道拖动都按整表手工行序恢复原位，重做回到拖过去的位置', async () => {
    const scenarios = [
      {
        name: '首张卡跨泳道',
        containerId: 'tbl_board_undo_first',
        rows: [
          { rowId: 'a', version: 1, cells: { c0: 'A', c2: 'st_doing', c1: 100 } },
          { rowId: 'b', version: 1, cells: { c0: 'B', c2: 'st_doing', c1: 200 } },
          { rowId: 'c', version: 1, cells: { c0: 'C', c2: 'st_todo', c1: 300 } },
        ] as readonly BaseWindowRow[],
        initialOrder: ['a', 'b', 'c'],
        draggedOrder: ['c', 'a', 'b'],
        move: (runtime: ReturnType<typeof useBoardRuntime>) =>
          runtime.moveCardToLane({
            row: runtime.getLaneCard(serializeGroupKey('st_todo'), 0)!,
            sourceLaneKeyId: serializeGroupKey('st_todo'),
            sourceIndex: 0,
            targetLaneKey: 'st_doing',
            targetLaneKeyId: serializeGroupKey('st_doing'),
          }),
      },
      {
        name: '前一行在另一条泳道',
        containerId: 'tbl_board_undo_other_lane',
        rows: [
          { rowId: 'a', version: 1, cells: { c0: 'A', c2: 'st_doing', c1: 100 } },
          { rowId: 'b', version: 1, cells: { c0: 'B', c2: 'st_todo', c1: 200 } },
          { rowId: 'c', version: 1, cells: { c0: 'C', c2: 'st_doing', c1: 300 } },
          { rowId: 'd', version: 1, cells: { c0: 'D', c2: 'st_todo', c1: 400 } },
        ] as readonly BaseWindowRow[],
        initialOrder: ['a', 'b', 'c', 'd'],
        draggedOrder: ['a', 'd', 'b', 'c'],
        move: (runtime: ReturnType<typeof useBoardRuntime>) =>
          runtime.moveCardToLane({
            row: runtime.getLaneCard(serializeGroupKey('st_todo'), 1)!,
            sourceLaneKeyId: serializeGroupKey('st_todo'),
            sourceIndex: 1,
            targetLaneKey: 'st_doing',
            targetLaneKeyId: serializeGroupKey('st_doing'),
            targetIndex: 0,
            placement: 'after' as const,
          }),
      },
      {
        name: '同泳道调整',
        containerId: 'tbl_board_undo_same_lane',
        rows: [
          { rowId: 'a', version: 1, cells: { c0: 'A', c2: 'st_doing', c1: 100 } },
          { rowId: 'b', version: 1, cells: { c0: 'B', c2: 'st_todo', c1: 200 } },
          { rowId: 'c', version: 1, cells: { c0: 'C', c2: 'st_todo', c1: 300 } },
        ] as readonly BaseWindowRow[],
        initialOrder: ['a', 'b', 'c'],
        draggedOrder: ['a', 'c', 'b'],
        move: (runtime: ReturnType<typeof useBoardRuntime>) =>
          runtime.reorderCardInLane({
            laneKeyId: serializeGroupKey('st_todo'),
            sourceIndex: 0,
            row: runtime.getLaneCard(serializeGroupKey('st_todo'), 0)!,
            targetIndex: 1,
            placement: 'after' as const,
          }),
      },
    ];
    for (const scenario of scenarios) {
      const harness = await createUndoHarness(scenario.containerId, scenario.rows);
      try {
        expect(await scenario.move(harness.runtime)).toBe(true);
        expect(harness.fixture.getRowOrder()).toEqual(scenario.draggedOrder);
        const undo = await harness.history.undo();
        expect(undo, scenario.name).toMatchObject({ performed: true, appliedCount: 1 });
        expect(harness.fixture.getRowOrder(), scenario.name).toEqual(scenario.initialOrder);
        const redo = await harness.history.redo();
        expect(redo, scenario.name).toMatchObject({ performed: true, appliedCount: 1 });
        expect(harness.fixture.getRowOrder(), scenario.name).toEqual(scenario.draggedOrder);
      } finally {
        harness.scope.stop();
      }
    }
  });

  it('查不到移动前的整表前一行时提示失败并放弃移动，不写入也不记撤销', async () => {
    const harness = await createUndoHarness(
      'tbl_board_undo_lookup_failed',
      [
        { rowId: 'a', version: 1, cells: { c0: 'A', c2: 'st_doing', c1: 100 } },
        { rowId: 'b', version: 1, cells: { c0: 'B', c2: 'st_todo', c1: 200 } },
        { rowId: 'c', version: 1, cells: { c0: 'C', c2: 'st_doing', c1: 300 } },
      ],
      { failLocate: true }
    );
    try {
      const moved = await harness.runtime.moveCardToLane({
        row: harness.runtime.getLaneCard(serializeGroupKey('st_todo'), 0)!,
        sourceLaneKeyId: serializeGroupKey('st_todo'),
        sourceIndex: 0,
        targetLaneKey: 'st_doing',
        targetLaneKeyId: serializeGroupKey('st_doing'),
      });
      expect(moved).toBe(false);
      expect(harness.runtime.notice.value).toContain('定位请求失败');
      expect(harness.fixture.moveBoardCardCalls).toHaveLength(0);
      expect(harness.fixture.getRowOrder()).toEqual(['a', 'b', 'c']);
      expect(harness.history.toolbarState.value.canUndo).toBe(false);
    } finally {
      harness.scope.stop();
    }
  });
});
