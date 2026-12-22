// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseGenerationItem,
  BaseGenerationOperations,
  BaseGenerationProgress,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { createApp, h, nextTick, ref } from 'vue';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GENERATION_MESSAGES_EN, formatGenerationMessage } from '../definitions/generationMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { computeGenerationBatchStats } from '../functions/gridGeneration';
import BaseGrid from './BaseGrid.vue';

function mockViewportGeometry(): void {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(520);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1040);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(520);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1040);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 1040,
    bottom: 520,
    width: 1040,
    height: 520,
    toJSON: () => ({}),
  });
}

function createStoppingFixture(initialProgress: BaseGenerationProgress, batchId: string) {
  let progress: BaseGenerationProgress = initialProgress;
  const stopCalls: string[] = [];
  const resumeCalls: { readonly batchId: string; readonly rowIds: readonly string[] }[] = [];
  const retryCalls: { readonly batchId: string; readonly rowIds: readonly string[] }[] = [];

  const rows: BaseWindowRow[] = Array.from({ length: 10 }, (_, idx) => ({
    rowId: `r${idx}`,
    version: 1,
    cells: { c0: `章节 ${idx + 1}`, c_ai: null },
    sources: { c_ai: null },
  }));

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
    submit: async () => ({ status: 'started', batchId }),
    async resume(_containerId, id) {
      const notStartedIds = progress.items
        .filter(item => item.state === 'not_started')
        .map(item => item.id);
      resumeCalls.push({ batchId: id, rowIds: notStartedIds });
      const nextItems: BaseGenerationItem[] = progress.items.map(item =>
        item.state === 'not_started' ? { id: item.id, state: 'completed' } : item
      );
      progress = { state: 'finished', inFlightCount: 0, items: nextItems };
      return { status: 'started', batchId: id };
    },
    async retry(_containerId, id, rowIds) {
      retryCalls.push({ batchId: id, rowIds: [...rowIds] });
      const nextItems: BaseGenerationItem[] = progress.items.map(item =>
        rowIds.includes(item.id) ? { id: item.id, state: 'completed' } : item
      );
      const hasNotStarted = nextItems.some(item => item.state === 'not_started');
      progress = {
        state: hasNotStarted ? 'stopped' : 'finished',
        inFlightCount: 0,
        items: nextItems,
      };
      return { status: 'started', batchId: id };
    },
    progress: async () => progress,
    async stop(_containerId, id) {
      stopCalls.push(id);
      const nextItems: BaseGenerationItem[] = progress.items.map(item =>
        item.state === 'queued' ? { id: item.id, state: 'not_started' } : item
      );
      const inFlight = nextItems.filter(item => item.state === 'running').length;
      progress = {
        state: inFlight > 0 ? 'stopping' : 'stopped',
        inFlightCount: inFlight,
        items: nextItems,
      };
    },
    cancelItem: async () => {},
    release: async () => {},
    stale: async () => ({ rows: [], nextOffset: null }),
  };

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v1', expectedLayoutRevision: 1 },
    generation,
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      return { start, rows: rows.slice(start, start + req.window.limit), nextCursor: null };
    },
    count: async () => rows.length,
    locate: async (_q, rowId) => {
      const idx = rows.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
    },
    subscribe: () => () => {},
    writeCell: async req => ({
      ok: true,
      result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
    }),
  };

  return {
    source,
    columns,
    stopCalls,
    resumeCalls,
    retryCalls,
    setProgress(next: BaseGenerationProgress) {
      progress = next;
    },
  };
}

function mountGrid(fixture: ReturnType<typeof createStoppingFixture>) {
  const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () =>
      h(BaseGrid, {
        ref: gridRef,
        table: {
          source: fixture.source,
          containerId: 'tbl_stop',
          columnIds: fixture.columns.map(c => c.id),
        },
        columns: fixture.columns,
        prefetchEnabled: false,
      }),
  });
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_k, fallback) => fallback,
  });
  mockViewportGeometry();
  app.mount(host);
  return {
    host,
    gridRef,
    unmount() {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    },
  };
}

// 方向键和筛选会把高亮项滚到可见，jsdom 不实现滚动。
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

describe('BaseGrid AI 生成列 stopping 结算与继续/重试交互', () => {
  it('覆盖 running → stopping（inFlightCount 4→1→0）→ stopped（8 完成、2 未发）→ resume → finished 全链路', async () => {
    vi.useFakeTimers();
    const initialItems: BaseGenerationItem[] = [
      { id: 'r0', state: 'completed' },
      { id: 'r1', state: 'completed' },
      { id: 'r2', state: 'completed' },
      { id: 'r3', state: 'completed' },
      { id: 'r4', state: 'running' },
      { id: 'r5', state: 'running' },
      { id: 'r6', state: 'running' },
      { id: 'r7', state: 'running' },
      { id: 'r8', state: 'queued' },
      { id: 'r9', state: 'queued' },
    ];
    const fixture = createStoppingFixture(
      { state: 'running', inFlightCount: 4, items: initialItems },
      'batch_drain'
    );
    const { host, gridRef, unmount } = mountGrid(fixture);

    try {
      await nextTick();
      await vi.advanceTimersByTimeAsync(20);

      // 启动铺开批次（running）
      gridRef.value?.openGenerationRunDialog(fixture.columns[1]);
      await nextTick();
      document.body.querySelector<HTMLInputElement>('[data-generation-scope="all"] input')?.click();
      await nextTick();
      document.body.querySelector<HTMLButtonElement>('[data-generation-rollout-submit="true"]')?.click();
      await vi.advanceTimersByTimeAsync(20);
      await nextTick();

      expect(host.querySelector('[data-generation-bar="true"]')?.getAttribute('data-generation-bar-state')).toBe(
        'running'
      );
      expect(host.querySelector('[data-generation-bar-stop="true"]')).not.toBeNull();
      expect(host.querySelector('[data-generation-header-stop="c_ai"]')).not.toBeNull();

      // 1. 点击停止 → 进入 stopping（inFlightCount = 4）
      host.querySelector<HTMLButtonElement>('[data-generation-bar-stop="true"]')?.click();
      await vi.advanceTimersByTimeAsync(20);
      await nextTick();

      const bar = host.querySelector<HTMLElement>('[data-generation-bar="true"]')!;
      expect(bar.getAttribute('data-generation-bar-state')).toBe('stopping');
      expect(bar.querySelector('.base-grid-gen__bar-text')?.textContent?.trim()).toBe(
        '正在停止，仍有 4 项待处理。'
      );
      // stopping 期间禁用/隐藏继续、重试失败项、停止与关闭按钮
      expect(bar.querySelector('[data-generation-bar-stop="true"]')).toBeNull();
      expect(bar.querySelector('[data-generation-bar-continue="true"]')).toBeNull();
      expect(bar.querySelector('[data-generation-bar-retry="true"]')).toBeNull();
      expect(bar.querySelector('[data-generation-bar-close="true"]')).toBeNull();

      // 列头角标不显示失败或已停止，也不再允许点击列头停止
      expect(host.querySelector('[data-generation-header-progress="true"]')).not.toBeNull();
      expect(host.querySelector('[data-generation-header-stopping="true"]')).not.toBeNull();
      expect(host.querySelector('[data-generation-header-stop="c_ai"]')).toBeNull();
      expect(host.querySelector('[data-generation-header-failed="true"]')).toBeNull();

      // 列头菜单在 stopping 期间既不显示停止也不显示重试失败项
      const headerCell = host.querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c_ai"]')!;
      gridRef.value?.openColumnMenu('c_ai', headerCell);
      await nextTick();
      expect(document.querySelector('.base-grid__menu-opt--gen-stop')).toBeNull();
      expect(document.querySelector('.base-grid__menu-opt--gen-retry')).toBeNull();

      // 打开批量弹窗在 stopping 期间提示待结算且禁用启动按钮
      gridRef.value?.openGenerationRunDialog(fixture.columns[1]);
      await nextTick();
      expect(document.querySelector('[data-generation-rollout-stopping="true"]')?.textContent).toContain(
        '正在停止，仍有 4 项待处理。'
      );
      expect(
        document.querySelector<HTMLButtonElement>('[data-generation-rollout-submit="true"]')?.disabled
      ).toBe(true);
      document.querySelector<HTMLButtonElement>('.modal-close')?.click();
      await nextTick();

      // 2. 轮询期间在途项从 4 降到 1
      fixture.setProgress({
        state: 'stopping',
        inFlightCount: 1,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'completed' },
          { id: 'r2', state: 'completed' },
          { id: 'r3', state: 'completed' },
          { id: 'r4', state: 'completed' },
          { id: 'r5', state: 'completed' },
          { id: 'r6', state: 'completed' },
          { id: 'r7', state: 'running' },
          { id: 'r8', state: 'not_started' },
          { id: 'r9', state: 'not_started' },
        ],
      });
      await vi.advanceTimersByTimeAsync(260);
      await nextTick();

      expect(bar.querySelector('.base-grid-gen__bar-text')?.textContent?.trim()).toBe(
        '正在停止，仍有 1 项待处理。'
      );
      expect(host.querySelector('[data-generation-header-progress="true"]')?.textContent).toContain('7/10');
      expect(host.querySelector('[data-generation-header-stop="c_ai"]')).toBeNull();

      // 3. 在途项归零 → 结算为 stopped（8 完成、2 未发）
      fixture.setProgress({
        state: 'stopped',
        inFlightCount: 0,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'completed' },
          { id: 'r2', state: 'completed' },
          { id: 'r3', state: 'completed' },
          { id: 'r4', state: 'completed' },
          { id: 'r5', state: 'completed' },
          { id: 'r6', state: 'completed' },
          { id: 'r7', state: 'completed' },
          { id: 'r8', state: 'not_started' },
          { id: 'r9', state: 'not_started' },
        ],
      });
      await vi.advanceTimersByTimeAsync(260);
      await nextTick();

      expect(bar.getAttribute('data-generation-bar-state')).toBe('stopped');
      expect(bar.querySelector('.base-grid-gen__bar-text')?.textContent?.trim()).toBe(
        '「AI 摘要」已完成 8/10'
      );
      expect(bar.querySelector('[data-generation-bar-cancelled="true"]')?.textContent?.trim()).toBe(
        '已停止，2 条未生成'
      );
      expect(bar.querySelector('[data-generation-bar-retry="true"]')).toBeNull();
      const continueBtn = bar.querySelector<HTMLButtonElement>('[data-generation-bar-continue="true"]')!;
      expect(continueBtn.textContent?.trim()).toBe('继续生成剩余 2 条');
      expect(host.querySelector('[data-row-id="r8"] [data-generation-cell-state="failed"]')).toBeNull();
      expect(host.querySelector('[data-generation-header="c_ai"]')).toBeNull();

      // 4. 点击继续生成剩余 2 条 → resume 只作用于 r8、r9 → finished
      continueBtn.click();
      await vi.advanceTimersByTimeAsync(20);
      await nextTick();

      expect(fixture.stopCalls).toEqual(['batch_drain']);
      expect(fixture.resumeCalls).toEqual([{ batchId: 'batch_drain', rowIds: ['r8', 'r9'] }]);
      expect(fixture.retryCalls).toEqual([]);
      expect(bar.getAttribute('data-generation-bar-state')).toBe('finished');
      expect(bar.querySelector('.base-grid-gen__bar-text')?.textContent?.trim()).toBe(
        '「AI 摘要」生成完成 · 成功 10/10'
      );
      expect(bar.querySelector('[data-generation-bar-continue="true"]')).toBeNull();
      expect(bar.querySelector('[data-generation-bar-close="true"]')).not.toBeNull();
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it('结算后同时存在 2 个未派发项与 1 个失败项：未生成只算 not_started，两按钮同时出现且各自只作用于自己的行', async () => {
    vi.useFakeTimers();
    const initialItems: BaseGenerationItem[] = [
      { id: 'r0', state: 'completed' },
      { id: 'r1', state: 'completed' },
      { id: 'r2', state: 'completed' },
      { id: 'r3', state: 'completed' },
      { id: 'r4', state: 'failed', reason: 'provider_rejected' },
      { id: 'r5', state: 'running' },
      { id: 'r6', state: 'running' },
      { id: 'r7', state: 'running' },
      { id: 'r8', state: 'queued' },
      { id: 'r9', state: 'queued' },
    ];
    const fixture = createStoppingFixture(
      { state: 'running', inFlightCount: 3, items: initialItems },
      'batch_mixed'
    );
    const { host, gridRef, unmount } = mountGrid(fixture);

    try {
      await nextTick();
      await vi.advanceTimersByTimeAsync(20);

      gridRef.value?.openGenerationRunDialog(fixture.columns[1]);
      await nextTick();
      document.body.querySelector<HTMLInputElement>('[data-generation-scope="all"] input')?.click();
      await nextTick();
      document.body.querySelector<HTMLButtonElement>('[data-generation-rollout-submit="true"]')?.click();
      await vi.advanceTimersByTimeAsync(20);
      await nextTick();

      // 点击停止进入 stopping（已有 1 个失败项，3 项仍在途）
      host.querySelector<HTMLButtonElement>('[data-generation-bar-stop="true"]')?.click();
      await vi.advanceTimersByTimeAsync(20);
      await nextTick();

      const bar = host.querySelector<HTMLElement>('[data-generation-bar="true"]')!;
      expect(bar.getAttribute('data-generation-bar-state')).toBe('stopping');
      expect(bar.querySelector('.base-grid-gen__bar-text')?.textContent?.trim()).toBe(
        '正在停止，仍有 3 项待处理。'
      );
      // stopping 期间即便已有失败项：列头也不显示成“失败 1”，单格重试按钮禁用，进度条不出现继续/重试按钮
      expect(host.querySelector('[data-generation-header-failed="true"]')).toBeNull();
      expect(host.querySelector('[data-generation-header-progress="true"]')).not.toBeNull();
      expect(bar.querySelector('[data-generation-bar-continue="true"]')).toBeNull();
      expect(bar.querySelector('[data-generation-bar-retry="true"]')).toBeNull();
      const cellRetryWhileStopping = host.querySelector<HTMLButtonElement>(
        '[data-row-id="r4"] [data-generation-cell-retry="true"]'
      )!;
      expect(cellRetryWhileStopping.disabled).toBe(true);

      // 3 个在途项全部完成结算 → stopped（7 完成、1 失败 r4、2 未发 r8/r9）
      fixture.setProgress({
        state: 'stopped',
        inFlightCount: 0,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'completed' },
          { id: 'r2', state: 'completed' },
          { id: 'r3', state: 'completed' },
          { id: 'r4', state: 'failed', reason: 'provider_rejected' },
          { id: 'r5', state: 'completed' },
          { id: 'r6', state: 'completed' },
          { id: 'r7', state: 'completed' },
          { id: 'r8', state: 'not_started' },
          { id: 'r9', state: 'not_started' },
        ],
      });
      await vi.advanceTimersByTimeAsync(260);
      await nextTick();

      // “未生成”只算 not_started（2 行），不含失败的 r4
      expect(bar.querySelector('[data-generation-bar-cancelled="true"]')?.textContent?.trim()).toBe(
        '已停止，2 条未生成'
      );
      expect(bar.querySelector('[data-generation-bar-failed="true"]')?.textContent?.trim()).toBe(
        '1 条失败'
      );
      expect(host.querySelector('[data-generation-header-failed="true"]')?.textContent?.trim()).toBe(
        '失败 1'
      );
      expect(
        host.querySelector<HTMLButtonElement>('[data-row-id="r4"] [data-generation-cell-retry="true"]')
          ?.disabled
      ).toBe(false);

      // 两个按钮同时出现
      const continueBtn = bar.querySelector<HTMLButtonElement>('[data-generation-bar-continue="true"]')!;
      const retryBtn = bar.querySelector<HTMLButtonElement>('[data-generation-bar-retry="true"]')!;
      expect(continueBtn.textContent?.trim()).toBe('继续生成剩余 2 条');
      expect(retryBtn.textContent?.trim()).toBe('重试失败项（1）');

      // 点击“继续生成剩余 2 条”只处理 not_started（r8、r9），保留失败项 r4
      continueBtn.click();
      await vi.advanceTimersByTimeAsync(20);
      await nextTick();

      expect(fixture.resumeCalls).toEqual([{ batchId: 'batch_mixed', rowIds: ['r8', 'r9'] }]);
      expect(fixture.retryCalls).toEqual([]);
      expect(bar.querySelector('[data-generation-bar-continue="true"]')).toBeNull();
      expect(bar.querySelector('[data-generation-bar-retry="true"]')?.textContent?.trim()).toBe(
        '重试失败项（1）'
      );

      // 再点击“重试失败项（1）”只重试 r4，完成后全部成功
      bar.querySelector<HTMLButtonElement>('[data-generation-bar-retry="true"]')?.click();
      await vi.advanceTimersByTimeAsync(20);
      await nextTick();

      expect(fixture.retryCalls).toEqual([{ batchId: 'batch_mixed', rowIds: ['r4'] }]);
      expect(bar.getAttribute('data-generation-bar-state')).toBe('finished');
      expect(bar.querySelector('.base-grid-gen__bar-text')?.textContent?.trim()).toBe(
        '「AI 摘要」生成完成 · 成功 10/10'
      );
      expect(bar.querySelector('[data-generation-bar-retry="true"]')).toBeNull();
      expect(host.querySelector('[data-generation-header-failed="true"]')).toBeNull();
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it('barStopping 中英文文案键与批次统计字段准确映射 inFlightCount 和 not_started', () => {
    const enTranslate = (key: string) =>
      GENERATION_MESSAGES_EN[key as keyof typeof GENERATION_MESSAGES_EN] ?? key;
    expect(
      formatGenerationMessage(undefined, 'base.grid.generation.barStopping', { count: 4 })
    ).toBe('正在停止，仍有 4 项待处理。');
    expect(
      formatGenerationMessage(enTranslate, 'base.grid.generation.barStopping', { count: 4 })
    ).toBe('Generation is stopping. 4 items are still being processed.');

    const stats = computeGenerationBatchStats({
      state: 'stopping',
      inFlightCount: 3,
      items: [
        { id: 'r0', state: 'completed' },
        { id: 'r1', state: 'running' },
        { id: 'r2', state: 'failed', reason: 'network' },
        { id: 'r3', state: 'not_started' },
      ],
    });
    expect(stats.isStopping).toBe(true);
    expect(stats.isRunning).toBe(true);
    expect(stats.inFlightCount).toBe(3);
    expect(stats.notStartedRowIds).toEqual(['r3']);
    expect(stats.failedRowIds).toEqual(['r2']);
  });
});
