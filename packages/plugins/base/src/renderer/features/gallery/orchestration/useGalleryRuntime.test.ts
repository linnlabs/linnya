import type {
  BaseRowChange,
  BaseRowWindow,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import { computed, effectScope, ref } from 'vue';
import type { BaseGridColumn, BaseGridTableSource } from '../../grid';
import { useGalleryRuntime } from './useGalleryRuntime';

const COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c0', label: '名称', type: 'text', width: 200 },
  { id: 'c1', label: '封面', type: 'image', width: 120 },
  { id: 'c2', label: '状态', type: 'status', width: 120 },
  { id: 'c3', label: '预算', type: 'number', width: 100 },
];

function createGalleryFixture(totalCount: number) {
  let count = totalCount;
  const listeners = new Set<(change: BaseRowChange) => void>();
  const readCalls: { start: number; limit: number; columnIds: readonly string[] }[] = [];

  const source: BaseRowWindowSource = {
    async count() {
      return count;
    },
    async locate() {
      return 0;
    },
    async readWindow(request): Promise<BaseRowWindow> {
      const start = request.window.kind === 'range' ? request.window.start : 0;
      const limit = request.window.limit;
      readCalls.push({
        start,
        limit,
        columnIds: [...request.columnIds],
      });
      const rows: BaseWindowRow[] = [];
      const end = Math.min(count, start + limit);
      for (let i = start; i < end; i += 1) {
        rows.push({
          rowId: `r_${i}`,
          version: 1,
          cells: {
            c0: `记录 ${i}`,
            c1: i % 2 === 0 ? { kind: 'assets', assetIds: [`img_${i}`] } : null,
            c2: 'st_doing',
            c3: i * 100,
          },
        });
      }
      return { start, rows, nextCursor: null };
    },
    async writeCell() {
      return {
        ok: true,
        result: { rowId: 'r_0', columnId: 'c0', version: 2 },
      };
    },
    subscribe(_containerId, listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    source,
    readCalls,
    setCount(next: number) {
      count = next;
    },
    emitChange(change: BaseRowChange) {
      for (const listener of listeners) listener(change);
    },
  };
}

async function flushAsync(): Promise<void> {
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 15));
}

describe('useGalleryRuntime', () => {
  it('十万行下只请求当前视口附近的数据块，并携带标题、封面和卡片字段列', async () => {
    const fixture = createGalleryFixture(100_000);
    const coverColumnId = ref<string | null | undefined>(undefined);
    const cardColumnIds = ref<readonly string[] | undefined>(['c2']);

    const scope = effectScope();
    const runtime = scope.run(() =>
      useGalleryRuntime({
        table: computed<BaseGridTableSource>(() => ({
          containerId: 'tbl_gallery',
          columnIds: COLUMNS.map(col => col.id),
          source: fixture.source,
        })),
        columns: computed(() => COLUMNS),
        coverColumnId: computed(() => coverColumnId.value),
        cardColumnIds: computed(() => cardColumnIds.value),
        titleColumnId: computed(() => 'c0'),
        prefetchEnabled: computed(() => false),
      })
    )!;

    await flushAsync();
    expect(runtime.totalRows.value).toBe(100_000);
    expect(runtime.activeCoverColumn.value?.id).toBe('c1');

    runtime.syncViewport({
      visibleFirst: 0,
      visibleLast: 11,
      renderFirst: 0,
      renderLast: 19,
    });
    await flushAsync();

    expect(fixture.readCalls.length).toBe(1);
    expect(fixture.readCalls[0].start).toBe(0);
    expect(fixture.readCalls[0].columnIds).toEqual(['c0', 'c1', 'c2']);
    expect(runtime.getRow(0)?.cells.c0).toBe('记录 0');
    expect(runtime.isRangeLoaded(0, 11)).toBe(true);

    // 跳转到 99,990 附近时仅补读尾部块
    runtime.syncViewport({
      visibleFirst: 99_988,
      visibleLast: 99_999,
      renderFirst: 99_980,
      renderLast: 99_999,
    });
    await flushAsync();
    expect(runtime.getRow(99_999)?.cells.c0).toBe('记录 99999');
    expect(fixture.readCalls.length).toBeLessThanOrEqual(3);

    scope.stop();
  });

  it('关闭封面列（null）后不再投影图片列，且底层表变更时刷新行数', async () => {
    const fixture = createGalleryFixture(50);
    const coverColumnId = ref<string | null | undefined>(null);

    const scope = effectScope();
    const runtime = scope.run(() =>
      useGalleryRuntime({
        table: computed<BaseGridTableSource>(() => ({
          containerId: 'tbl_gallery',
          columnIds: COLUMNS.map(col => col.id),
          source: fixture.source,
        })),
        columns: computed(() => COLUMNS),
        coverColumnId: computed(() => coverColumnId.value),
        cardColumnIds: computed(() => ['c2', 'c3']),
        titleColumnId: computed(() => 'c0'),
        prefetchEnabled: computed(() => false),
      })
    )!;

    await flushAsync();
    expect(runtime.activeCoverColumn.value).toBeNull();
    expect(runtime.requestedColumnIds.value).toEqual(['c0', 'c2', 'c3']);

    fixture.setCount(52);
    fixture.emitChange({
      containerId: 'tbl_gallery',
      rowId: 'r_51',
      version: 1,
    });
    await flushAsync();
    expect(runtime.totalRows.value).toBe(52);

    scope.stop();
  });
});
