import { computed, effectScope, ref, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import type { GridClipboardPayload } from '../functions/gridClipboard';
import type { GridNormalizedBounds } from '../functions/gridSelection';
import { useGridCopyController } from './useGridCopyController';

function createDeferredSource(totalRows: number) {
  const pendingResolvers: Array<() => void> = [];
  let readCalls = 0;

  const source: BaseRowWindowSource = {
    async readWindow(request) {
      readCalls += 1;
      const start = request.window.kind === 'range' ? request.window.start : 0;
      const limit = request.window.limit;
      await new Promise<void>(resolve => {
        pendingResolvers.push(resolve);
      });
      const rows: BaseWindowRow[] = [];
      for (let i = start; i < Math.min(totalRows, start + limit); i += 1) {
        rows.push({
          rowId: `r${i}`,
          version: 1,
          cells: {
            c0: i === 0 ? '=SUM(A1:A2)' : `00${i}`,
            c1: -i,
          },
        });
      }
      return {
        start,
        rows,
        total: totalRows,
        nextCursor: null,
        hasMore: start + rows.length < totalRows,
      };
    },
    async count() {
      return totalRows;
    },
    async locate(_query, rowId) {
      const idx = Number(rowId.slice(1));
      return Number.isSafeInteger(idx) && idx >= 0 && idx < totalRows ? idx : null;
    },
    subscribe() {
      return () => {};
    },
    async writeCell() {
      return { ok: false, code: 'invalid_value', message: 'readonly test source' };
    },
  };

  return {
    source,
    getReadCalls: () => readCalls,
    flushNext: () => {
      const next = pendingResolvers.shift();
      next?.();
    },
    flushAll: async () => {
      while (pendingResolvers.length > 0) {
        pendingResolvers.shift()?.();
        await Promise.resolve();
      }
    },
  };
}

describe('useGridCopyController', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 160 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
  ];

  it('fetches unloaded rows across multiple windows with live progress before writing clipboard', async () => {
    const deferred = createDeferredSource(1000);
    const delivered: GridClipboardPayload[] = [];
    const progressSnapshots: Array<{ active: boolean; loaded: number; total: number }> = [];

    const scope = effectScope();
    const controller = scope.run(() =>
      useGridCopyController({
        source: ref(deferred.source),
        containerId: ref('t1'),
        filter: ref(undefined),
        sorts: ref([]),
        resolvedColumns: computed(() => columns),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        selectionBounds: computed<GridNormalizedBounds>(() => ({
          startRow: 0,
          endRow: 599, // 600 行 = 3 个 200 行块
          startCol: 0,
          endCol: 1,
          rowCount: 600,
          colCount: 2,
          anchorRowId: 'r0',
          anchorColumnId: 'c0',
          focusRowId: null,
          focusColumnId: 'c1',
        })),
        getCachedRow: () => undefined,
        isRangeLoaded: () => false,
        clipboardWriter: shallowRef(payload => {
          delivered.push(payload);
        }),
      })
    );
    if (!controller) throw new Error('expected controller');

    const copyPromise = controller.copySelection();
    await Promise.resolve();
    progressSnapshots.push({
      active: controller.state.value.active,
      loaded: controller.state.value.loadedRows,
      total: controller.state.value.totalRows,
    });

    // 依次释放 3 个块，确认每块到达都推进进度且只有全部取齐才写入剪贴板。
    deferred.flushNext();
    await vi.waitFor(() => expect(controller.state.value.loadedRows).toBe(200));
    progressSnapshots.push({
      active: controller.state.value.active,
      loaded: controller.state.value.loadedRows,
      total: controller.state.value.totalRows,
    });
    expect(delivered).toHaveLength(0);

    deferred.flushNext();
    await vi.waitFor(() => expect(controller.state.value.loadedRows).toBe(400));
    expect(delivered).toHaveLength(0);

    deferred.flushNext();
    const payload = await copyPromise;

    expect(deferred.getReadCalls()).toBe(3);
    expect(progressSnapshots[0]).toEqual({ active: true, loaded: 0, total: 600 });
    expect(progressSnapshots[1]).toEqual({ active: true, loaded: 200, total: 600 });
    expect(controller.state.value).toEqual({
      active: false,
      loadedRows: 0,
      totalRows: 0,
      errorMessage: null,
    });
    expect(delivered).toHaveLength(1);
    expect(payload?.rowCount).toBe(600);
    expect(payload?.text.split('\n')[0]).toBe("'=SUM(A1:A2)\t0");
    expect(payload?.text.split('\n')[599]).toBe('00599\t-599');
    scope.stop();
  });

  it('cancels an in-flight cross-window copy without writing to clipboard', async () => {
    const deferred = createDeferredSource(1000);
    const delivered: GridClipboardPayload[] = [];

    const scope = effectScope();
    const controller = scope.run(() =>
      useGridCopyController({
        source: ref(deferred.source),
        containerId: ref('t1'),
        filter: ref(undefined),
        sorts: ref([]),
        resolvedColumns: computed(() => columns),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        selectionBounds: computed<GridNormalizedBounds>(() => ({
          startRow: 0,
          endRow: 599,
          startCol: 0,
          endCol: 1,
          rowCount: 600,
          colCount: 2,
          anchorRowId: 'r0',
          anchorColumnId: 'c0',
          focusRowId: null,
          focusColumnId: 'c1',
        })),
        getCachedRow: () => undefined,
        isRangeLoaded: () => false,
        clipboardWriter: shallowRef(payload => {
          delivered.push(payload);
        }),
      })
    );
    if (!controller) throw new Error('expected controller');

    const copyPromise = controller.copySelection();
    await Promise.resolve();
    expect(controller.state.value.active).toBe(true);

    // 在第 1 块返回前取消：不得继续拉下一块，也不得写入剪贴板。
    controller.cancelCopy();
    expect(controller.state.value.active).toBe(false);
    deferred.flushNext();
    const result = await copyPromise;

    expect(result).toBeNull();
    expect(deferred.getReadCalls()).toBe(1);
    expect(delivered).toHaveLength(0);
    scope.stop();
  });

  it('rejects selections exceeding the configured copy cap without issuing window reads', async () => {
    const deferred = createDeferredSource(50_000);
    const delivered: GridClipboardPayload[] = [];

    const scope = effectScope();
    const controller = scope.run(() =>
      useGridCopyController({
        source: ref(deferred.source),
        containerId: ref('t1'),
        filter: ref(undefined),
        sorts: ref([]),
        resolvedColumns: computed(() => columns),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        selectionBounds: computed<GridNormalizedBounds>(() => ({
          startRow: 0,
          endRow: 19_999,
          startCol: 0,
          endCol: 1,
          rowCount: 20_000,
          colCount: 2,
          anchorRowId: 'r0',
          anchorColumnId: 'c0',
          focusRowId: null,
          focusColumnId: 'c1',
        })),
        getCachedRow: () => undefined,
        isRangeLoaded: () => false,
        clipboardWriter: shallowRef(payload => {
          delivered.push(payload);
        }),
      })
    );
    if (!controller) throw new Error('expected controller');

    const result = await controller.copySelection();
    expect(result).toBeNull();
    expect(deferred.getReadCalls()).toBe(0);
    expect(delivered).toHaveLength(0);
    expect(controller.state.value.errorMessage).toContain('10,000');
    scope.stop();
  });
});
