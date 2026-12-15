import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { effectScope } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../../grid';
import { DETAIL_PRELOAD_FALLBACK_MS, useRecordDetailOpen } from './useRecordDetailOpen';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 16): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

describe('useRecordDetailOpen', () => {
  const visibleColumns: readonly BaseGridColumn[] = [
    { id: 'c_title', label: '标题', type: 'text', width: 180 },
  ];
  const hiddenColumns: readonly BaseGridColumn[] = [
    { id: 'c_hidden', label: '隐藏列', type: 'text', width: 160 },
  ];

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('preloads visible and hidden columns before opening on a fast read', async () => {
    const readColumns: (readonly string[])[] = [];
    const rows: readonly BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { c_title: '首条', c_hidden: '隐藏值' } },
      { rowId: 'r1', version: 1, cells: { c_title: '次条', c_hidden: '隐藏值 2' } },
    ];
    const source: BaseRowWindowSource = {
      async locate(_q, id) {
        const idx = rows.findIndex(r => r.rowId === id);
        return idx >= 0 ? idx : null;
      },
      async count() {
        return rows.length;
      },
      async readWindow(req) {
        readColumns.push([...req.columnIds]);
        const start = req.window.kind === 'range' ? req.window.start : 0;
        const projected = rows.slice(start, start + req.window.limit).map(r => {
          const cells: Record<string, JsonValue> = {};
          for (const id of req.columnIds) cells[id] = r.cells[id] ?? null;
          return { ...r, cells };
        });
        return { start, rows: projected, nextCursor: null };
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_1',
      columnIds: ['c_title'],
      hiddenColumns,
      sorts: [],
    };

    const scope = effectScope();
    const ctrl = scope.run(() =>
      useRecordDetailOpen({
        resolveTable: () => table,
        tableRows: () => readRowsByQuery(table.source),
        columns: () => visibleColumns,
        hiddenColumns: () => hiddenColumns,
      })
    );
    if (!ctrl) throw new Error('expected controller');

    ctrl.openFromView('r1');
    // 预读尚未返回前不挂载面板，但 active 为 true 以便表数据源保持激活。
    expect(ctrl.detailRow.value).toBeNull();
    expect(ctrl.active.value).toBe(true);

    await flushMicrotasks();

    expect(ctrl.detailRow.value).toBe('r1');
    expect(ctrl.preloaded.value?.kind).toBe('loaded');
    if (ctrl.preloaded.value?.kind === 'loaded') {
      expect(ctrl.preloaded.value.result.row?.cells).toEqual({
        c_title: '次条',
        c_hidden: '隐藏值 2',
      });
      expect(ctrl.preloaded.value.result.nav).toEqual({
        index: 1,
        total: 2,
        canPrev: true,
        canNext: false,
      });
    }
    expect(readColumns).toEqual([['c_title', 'c_hidden']]);

    scope.stop();
  });

  it('mounts the panel with a pending preload when reading exceeds the slow threshold', async () => {
    vi.useFakeTimers();
    const locateGate = deferred<number | null>();
    const row: BaseWindowRow = { rowId: 'r0', version: 1, cells: { c_title: '慢读记录', c_hidden: '密' } };
    const locate = vi.fn(() => locateGate.promise);
    const source: BaseRowWindowSource = {
      locate,
      async count() {
        return 1;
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
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_1',
      columnIds: ['c_title'],
      hiddenColumns,
      sorts: [],
    };

    const scope = effectScope();
    const ctrl = scope.run(() =>
      useRecordDetailOpen({
        resolveTable: () => table,
        tableRows: () => readRowsByQuery(table.source),
        columns: () => visibleColumns,
        hiddenColumns: () => hiddenColumns,
      })
    );
    if (!ctrl) throw new Error('expected controller');

    ctrl.openFromView('r0');
    vi.advanceTimersByTime(DETAIL_PRELOAD_FALLBACK_MS - 1);
    expect(ctrl.detailRow.value).toBeNull();

    vi.advanceTimersByTime(1);
    expect(ctrl.detailRow.value).toBe('r0');
    expect(ctrl.preloaded.value?.kind).toBe('pending');
    expect(locate).toHaveBeenCalledTimes(1);

    if (ctrl.preloaded.value?.kind !== 'pending') throw new Error('expected pending preload');
    const pendingPromise = ctrl.preloaded.value.promise;
    locateGate.resolve(0);
    const resolved = await pendingPromise;
    expect(resolved?.row?.cells.c_title).toBe('慢读记录');
    expect(resolved?.nav).toEqual({ index: 0, total: 1, canPrev: false, canNext: false });

    scope.stop();
  });

  it('opens the panel with an error preload when reading rejects instead of swallowing the error', async () => {
    const source: BaseRowWindowSource = {
      async locate() {
        throw new Error('storage failed');
      },
      async count() {
        return 0;
      },
      async readWindow() {
        return { start: 0, rows: [], nextCursor: null };
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_1',
      columnIds: ['c_title'],
      sorts: [],
    };

    const scope = effectScope();
    const ctrl = scope.run(() =>
      useRecordDetailOpen({
        resolveTable: () => table,
        tableRows: () => readRowsByQuery(table.source),
        columns: () => visibleColumns,
        hiddenColumns: () => [],
      })
    );
    if (!ctrl) throw new Error('expected controller');

    ctrl.openFromView('r0');
    await flushMicrotasks();

    expect(ctrl.detailRow.value).toBe('r0');
    expect(ctrl.preloaded.value?.kind).toBe('error');
    if (ctrl.preloaded.value?.kind === 'error') {
      expect(ctrl.preloaded.value.error).toBeInstanceOf(Error);
    }

    scope.stop();
  });

  it('ignores stale preload results when switching rows or closing mid-flight', async () => {
    const gateA = deferred<number | null>();
    const gateB = deferred<number | null>();
    const rows: readonly BaseWindowRow[] = [
      { rowId: 'rA', version: 1, cells: { c_title: '记录 A' } },
      { rowId: 'rB', version: 1, cells: { c_title: '记录 B' } },
    ];
    const source: BaseRowWindowSource = {
      locate(_q, id) {
        return id === 'rA' ? gateA.promise : gateB.promise;
      },
      async count() {
        return rows.length;
      },
      async readWindow(req) {
        const start = req.window.kind === 'range' ? req.window.start : 0;
        return { start, rows: rows.slice(start, start + 1), nextCursor: null };
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_1',
      columnIds: ['c_title'],
      sorts: [],
    };

    const scope = effectScope();
    const ctrl = scope.run(() =>
      useRecordDetailOpen({
        resolveTable: () => table,
        tableRows: () => readRowsByQuery(table.source),
        columns: () => visibleColumns,
        hiddenColumns: () => [],
      })
    );
    if (!ctrl) throw new Error('expected controller');

    // 先点 rA（慢），未返回前切点 rB（快）-> 打开 rB，迟到的 rA 不得覆盖。
    ctrl.openFromView('rA');
    ctrl.openFromView('rB');
    gateB.resolve(1);
    await flushMicrotasks();
    expect(ctrl.detailRow.value).toBe('rB');

    gateA.resolve(0);
    await flushMicrotasks();
    expect(ctrl.detailRow.value).toBe('rB');
    if (ctrl.preloaded.value?.kind === 'loaded') {
      expect(ctrl.preloaded.value.rowId).toBe('rB');
    }

    // 关掉后重新发起一个慢预读，再立刻关掉 -> 迟到回包不得重新把面板弹开。
    ctrl.close();
    const gateC = deferred<number | null>();
    source.locate = () => gateC.promise;
    ctrl.openFromView('rA');
    ctrl.close();
    gateC.resolve(0);
    await flushMicrotasks();
    expect(ctrl.detailRow.value).toBeNull();
    expect(ctrl.active.value).toBe(false);

    scope.stop();
  });

  it('deduplicates repeated opens of the same occurrence and repositions in place across groups', async () => {
    const locate = vi.fn(async () => (activeGroup === 'g2' ? 2 : 1));
    const readWindow = vi.fn(async () => ({
      start: activeGroup === 'g2' ? 2 : 1,
      rows: [{ rowId: 'r_same', version: 1, cells: { c_title: '多选行' } }],
      nextCursor: null,
    }));
    const source: BaseRowWindowSource = {
      locate,
      async count() {
        return 4;
      },
      readWindow,
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_1',
      columnIds: ['c_title'],
      sorts: [],
    };
    let activeGroup = 'g1';
    let currentGroup = 'g1';
    const prepareOpenFromView = vi.fn(() => {
      currentGroup = activeGroup;
    });

    const scope = effectScope();
    const ctrl = scope.run(() =>
      useRecordDetailOpen({
        resolveTable: () => table,
        tableRows: () => readRowsByQuery(table.source),
        columns: () => visibleColumns,
        hiddenColumns: () => [],
        resolveTargetOccurrenceKey: () => activeGroup,
        resolveCurrentOccurrenceKey: () => currentGroup,
        prepareOpenFromView,
      })
    );
    if (!ctrl) throw new Error('expected controller');

    // 首次打开 g1 里的 r_same。
    ctrl.openFromView('r_same');
    await flushMicrotasks();
    expect(ctrl.detailRow.value).toBe('r_same');
    expect(locate).toHaveBeenCalledTimes(1);
    const firstToken = ctrl.preloaded.value?.token;

    // 重复点击同一处（g1 里的 r_same）：完全无操作，不重新读取。
    ctrl.openFromView('r_same');
    ctrl.openFromView('r_same');
    await flushMicrotasks();
    expect(locate).toHaveBeenCalledTimes(1);
    expect(ctrl.preloaded.value?.token).toBe(firstToken);

    // 面板保持打开时点击 g2 里的同一行 r_same：后台重定位并交付新 token，不关闭面板。
    activeGroup = 'g2';
    ctrl.openFromView('r_same');
    expect(ctrl.detailRow.value).toBe('r_same');
    await flushMicrotasks();
    expect(locate).toHaveBeenCalledTimes(2);
    expect(ctrl.preloaded.value?.token).not.toBe(firstToken);
    expect(ctrl.preloaded.value?.kind).toBe('loaded');
    if (ctrl.preloaded.value?.kind === 'loaded') {
      expect(ctrl.preloaded.value.result.nav.index).toBe(2);
    }

    // 面板已开时切换到另一行 r_other：直接切换 rowId 并清空 preloaded，保留原有旧记录变淡语义。
    ctrl.openFromView('r_other');
    expect(ctrl.detailRow.value).toBe('r_other');
    expect(ctrl.preloaded.value).toBeNull();

    scope.stop();
  });
});
