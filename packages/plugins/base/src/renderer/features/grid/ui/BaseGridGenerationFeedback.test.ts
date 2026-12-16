// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseGenerationOperations,
  BaseGenerationProgress,
  BaseRowChange,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function mockViewportGeometry(): void {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(480);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1120);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(480);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1120);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 1120,
    height: 480,
    top: 0,
    left: 0,
    right: 1120,
    bottom: 480,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

describe('BaseGrid AI 生成列反馈与过期刷新', () => {
  it('改写依据列后立即按受影响行刷新过期标记且不重扫整列；无关列不查；外部编辑单行刷新', async () => {
    const staleCalls: { columnId: string; offset?: number; limit?: number; rowIds?: readonly string[] }[] = [];
    const staleByRow = new Map<string, { inputsChanged: boolean; settingsChanged: boolean }>([
      ['r0', { inputsChanged: true, settingsChanged: false }],
    ]);
    const listeners = new Set<(change: BaseRowChange) => void>();
    const rows: BaseWindowRow[] = [
      {
        rowId: 'r0',
        version: 1,
        cells: { c0: '章节 1', c1: '备注 1', c_ai: '已有摘要 1' },
        sources: {
          c_ai: {
            kind: 'generation',
            batchId: 'b0',
            settingsRevision: 1,
            inputRevision: 1,
            modelId: 'm1',
          },
        },
      },
      {
        rowId: 'r1',
        version: 1,
        cells: { c0: '章节 2', c1: '备注 2', c_ai: '已有摘要 2' },
        sources: {
          c_ai: {
            kind: 'generation',
            batchId: 'b0',
            settingsRevision: 1,
            inputRevision: 1,
            modelId: 'm1',
          },
        },
      },
      {
        rowId: 'r2',
        version: 1,
        cells: { c0: '章节 3', c1: '备注 3', c_ai: '已有摘要 3' },
        sources: {
          c_ai: {
            kind: 'generation',
            batchId: 'b0',
            settingsRevision: 1,
            inputRevision: 1,
            modelId: 'm1',
          },
        },
      },
    ];
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '章节', type: 'text', width: 160 },
      { id: 'c1', label: '无关备注', type: 'text', width: 140 },
      {
        id: 'c_ai',
        label: 'AI 摘要',
        type: 'text',
        width: 240,
        generation: {
          revision: 1,
          settings: { kind: 'text', inputColumnIds: ['c0'], template: '总结 {{1}}' },
        },
      },
      {
        id: 'c_second',
        label: 'AI 标题',
        type: 'text',
        width: 200,
        generation: {
          revision: 1,
          settings: { kind: 'text', inputColumnIds: ['c0'], template: '拟标题 {{1}}' },
        },
      },
    ];
    const generation: BaseGenerationOperations = {
      configure: async () => ({ revision: 2 }),
      submit: async () => ({ status: 'nothing_to_generate', items: [] }),
      resume: async () => ({ status: 'invalid_request' }),
      retry: async () => ({ status: 'invalid_request' }),
      progress: async () => ({ state: 'finished', inFlightCount: 0, items: [] }),
      stop: async () => {},
      cancelItem: async () => {},
      release: async () => {},
      async stale(target) {
        const rowIds = 'rowIds' in target ? target.rowIds : null;
        staleCalls.push('rowIds' in target ? { columnId: target.columnId, rowIds: target.rowIds }
          : { columnId: target.columnId, offset: target.offset, limit: target.limit });
        const slice = 'rowIds' in target ? rows.filter(row => rowIds?.includes(row.rowId))
          : rows.slice(target.offset, target.offset + target.limit);
        const hits = slice
          .map(r => {
            const info = staleByRow.get(r.rowId);
            return info ? { rowId: r.rowId, ...info } : null;
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);
        return {
          rows: hits,
          nextOffset: 'limit' in target && target.offset + target.limit < rows.length ? target.offset + target.limit : null,
        };
      },
    };
    const source: BaseRowWindowSource = {
      layoutTarget: { viewId: 'v1', expectedLayoutRevision: 1 },
      generation,
      async readWindow(req) {
        const start = req.window.kind === 'range' ? req.window.start : 0;
        return { start, rows: rows.slice(start, start + req.window.limit), nextCursor: null };
      },
      async count() {
        return rows.length;
      },
      async locate(_q, rowId) {
        const idx = rows.findIndex(r => r.rowId === rowId);
        return idx >= 0 ? idx : null;
      },
      subscribe(_containerId, listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      async writeCell(req) {
        const idx = rows.findIndex(r => r.rowId === req.rowId);
        if (idx < 0) return { ok: false, code: 'not_found', message: 'not found' };
        const target = rows[idx];
        const nextVersion = target.version + 1;
        rows[idx] = {
          ...target,
          version: nextVersion,
          cells: { ...target.cells, [req.columnId]: req.value },
        };
        if (req.columnId === 'c0') {
          staleByRow.set(req.rowId, { inputsChanged: true, settingsChanged: false });
        }
        // 同步派发 subscribe 回声，验证本网格确认写回后不会对无关列重复查过期。
        for (const fn of listeners) {
          fn({ containerId: req.containerId, rowId: target.rowId, version: nextVersion });
        }
        return {
          ok: true,
          result: { rowId: target.rowId, columnId: req.columnId, version: nextVersion },
        };
      },
    };

    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table: { source, containerId: 'tbl_stale', columnIds: columns.map(c => c.id) },
          columns,
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      mockViewportGeometry();
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r0"] [data-column-id="c_ai"] [data-generation-cell-state="stale"], [data-row-id="r0"] [data-column-id="c_ai"][data-generation-cell-state="stale"]')).not.toBeNull();
      });
      expect(host.querySelector('[data-row-id="r1"] [data-generation-cell-state="stale"]')).toBeNull();
      expect(staleCalls).toEqual(expect.arrayContaining([
        { columnId: 'c_ai', offset: 0, limit: 500 },
        { columnId: 'c_second', offset: 0, limit: 500 },
      ]));
      const initialCallCount = staleCalls.length;

      // 1. 改写无关列 c1：即使同步触发 subscribe，也不发任何过期查询。
      await gridRef.value?.writeCellValue(1, 'c1', '新备注');
      await new Promise(resolve => {
        globalThis.setTimeout(resolve, 20);
      });
      expect(staleCalls.length).toBe(initialCallCount);

      // 2. 改写依据列 c0（r1）：立即按受影响行 r1 查过期并出现“依据已变”。
      await gridRef.value?.writeCellValue(1, 'c0', '章节 2（已改）');
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r1"] [data-generation-cell-state="stale"]')).not.toBeNull();
      });
      expect(staleCalls.slice(initialCallCount)).toEqual([
        { columnId: 'c_ai', rowIds: ['r1'] },
        { columnId: 'c_second', rowIds: ['r1'] },
      ]);
      expect(host.querySelector('[data-row-id="r0"] [data-generation-cell-state="stale"]')).not.toBeNull();

      // 3. 模拟详情面板等外部途径修改 r2：仅查询 r2。
      const beforeExternal = staleCalls.length;
      staleByRow.set('r2', { inputsChanged: true, settingsChanged: false });
      for (const fn of listeners) {
        fn({ containerId: 'tbl_stale', rowId: 'r2', version: 2 });
      }
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r2"] [data-generation-cell-state="stale"]')).not.toBeNull();
      });
      expect(staleCalls.slice(beforeExternal)).toEqual([
        { columnId: 'c_ai', rowIds: ['r2'] },
        { columnId: 'c_second', rowIds: ['r2'] },
      ]);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('列头状态按口径区分：用户停止未生成不标异常；真失败显示可读「失败 N」而非「!N」；过期显示「需要重新生成 N」', async () => {
    let currentProgress: BaseGenerationProgress = {
      state: 'stopped',
      inFlightCount: 0,
      items: [
        { id: 'r0', state: 'completed' },
        ...Array.from({ length: 16 }, (_, idx) => ({
          id: `r${idx + 1}`,
          state: 'not_started' as const,
        })),
      ],
    };
    let staleRows: readonly { rowId: string; inputsChanged: boolean; settingsChanged: boolean }[] = [];

    const rows: BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { c0: '章节 1', c_ai: '摘要 1' } },
      { rowId: 'r1', version: 1, cells: { c0: '章节 2', c_ai: null } },
      { rowId: 'r2', version: 1, cells: { c0: '章节 3', c_ai: null } },
    ];
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '章节', type: 'text', width: 160 },
      {
        id: 'c_ai',
        label: 'AI 摘要',
        type: 'text',
        width: 240,
        generation: {
          revision: 1,
          settings: { kind: 'text', inputColumnIds: ['c0'], template: '总结 {{1}}' },
        },
      },
    ];
    const generation: BaseGenerationOperations = {
      configure: async () => ({ revision: 2 }),
      submit: async () => ({ status: 'started', batchId: 'b_hdr', total: currentProgress.items.length, skipped: 0 }),
      resume: async () => ({ status: 'invalid_request' }),
      retry: async () => ({ status: 'started', batchId: 'b_hdr', total: 2, skipped: 0 }),
      progress: async () => currentProgress,
      stop: async () => {},
      cancelItem: async () => {},
      release: async () => {},
      stale: async () => ({ rows: staleRows, nextOffset: null }),
    };
    const source: BaseRowWindowSource = {
      layoutTarget: { viewId: 'v1', expectedLayoutRevision: 1 },
      generation,
      async readWindow(req) {
        const start = req.window.kind === 'range' ? req.window.start : 0;
        return { start, rows: rows.slice(start, start + req.window.limit), nextCursor: null };
      },
      async count() {
        return rows.length;
      },
      async locate(_q, rowId) {
        const idx = rows.findIndex(r => r.rowId === rowId);
        return idx >= 0 ? idx : null;
      },
      subscribe() {
        return () => {};
      },
      async writeCell(req) {
        return {
          ok: true,
          result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
        };
      },
    };

    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table: { source, containerId: 'tbl_hdr', columnIds: columns.map(c => c.id) },
          columns,
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      mockViewportGeometry();
      app.mount(host);
      await nextTick();

      // 场景 1：仅停止取消（16 行未派发，0 真失败）——列头绝不出现异常角标，也不挂空容器。
      gridRef.value?.openGenerationRunDialog(columns[1]);
      await nextTick();
      document.body.querySelector<HTMLButtonElement>('[data-generation-run-sample="true"]')?.click();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-bar="true"]')).not.toBeNull();
      });
      expect(host.querySelector('[data-generation-header-failed="true"]')).toBeNull();
      expect(host.querySelector('[data-generation-header="c_ai"]')).toBeNull();

      // 场景 2：真失败 2 行——列头显示可读「失败 2」（绝非「!2」），悬停提示说明详情。
      currentProgress = {
        state: 'finished',
        inFlightCount: 0,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'failed', reason: 'provider_rejected' },
          { id: 'r2', state: 'failed', reason: 'network' },
        ],
      };
      gridRef.value?.openGenerationRunDialog(columns[1]);
      await nextTick();
      document.body.querySelector<HTMLButtonElement>('[data-generation-run-sample="true"]')?.click();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-header-failed="true"]')).not.toBeNull();
      });
      const failedPill = host.querySelector<HTMLElement>('[data-generation-header-failed="true"]')!;
      expect(failedPill.textContent?.trim()).toBe('失败 2');
      expect(failedPill.textContent?.trim()).not.toContain('!');
      expect(failedPill.getAttribute('data-linnya-tooltip')).toContain('2');

      // 场景 3：无失败但有 2 行过期——列头显示可读「需要重新生成 2」（绝非孤零零的数字「2」）。
      currentProgress = {
        state: 'finished',
        inFlightCount: 0,
        items: [{ id: 'r0', state: 'completed' }],
      };
      staleRows = [
        { rowId: 'r0', inputsChanged: true, settingsChanged: false },
        { rowId: 'r1', inputsChanged: true, settingsChanged: false },
      ];
      gridRef.value?.openGenerationRunDialog(columns[1]);
      await nextTick();
      document.body.querySelector<HTMLButtonElement>('[data-generation-run-sample="true"]')?.click();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-header-stale="true"]')).not.toBeNull();
      });
      const stalePill = host.querySelector<HTMLElement>('[data-generation-header-stale="true"]')!;
      expect(stalePill.textContent?.trim()).toBe('需要重新生成 2');
      expect(stalePill.getAttribute('data-linnya-tooltip')).toContain('2');

      // 场景 4：运行中——列头显示进度与停止钮，不显示失败角标。
      currentProgress = {
        state: 'running',
        inFlightCount: 1,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'running' },
          { id: 'r2', state: 'queued' },
        ],
      };
      gridRef.value?.openGenerationRunDialog(columns[1]);
      await nextTick();
      document.body.querySelector<HTMLButtonElement>('[data-generation-run-sample="true"]')?.click();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-header-progress="true"]')).not.toBeNull();
      });
      expect(host.querySelector('[data-generation-header-progress="true"]')?.textContent).toContain('1/3');
      expect(host.querySelector('[data-generation-header-failed="true"]')).toBeNull();
      expect(host.querySelector('[data-generation-header-stop="c_ai"]')).not.toBeNull();
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});
