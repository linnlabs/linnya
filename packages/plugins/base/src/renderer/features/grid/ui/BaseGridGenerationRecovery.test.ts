// @vitest-environment jsdom
import { showNotice } from '../../../shared/testkit/workspaceNotifications';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseGenerationItem,
  BaseGenerationOperations,
  BaseGenerationProgress,
  BaseRecoverableGenerationBatch,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { createApp, h, nextTick, ref, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function mockViewportGeometry(): void {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(520);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1160);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(520);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1160);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 1160,
    bottom: 520,
    width: 1160,
    height: 520,
    toJSON: () => ({}),
  });
}

function makeRunningItems(): BaseGenerationItem[] {
  return [
    { id: 'r0', state: 'completed' },
    { id: 'r1', state: 'completed' },
    { id: 'r2', state: 'running' },
    { id: 'r3', state: 'running' },
    { id: 'r4', state: 'queued' },
    { id: 'r5', state: 'queued' },
  ];
}

function makeRecoverableBatch(
  overrides?: Partial<BaseRecoverableGenerationBatch>
): BaseRecoverableGenerationBatch {
  const progress: BaseGenerationProgress = overrides?.progress ?? {
    state: 'running',
    inFlightCount: 2,
    items: makeRunningItems(),
  };
  return {
    batchId: overrides?.batchId ?? 'batch_rec_1',
    columnId: overrides?.columnId ?? 'c_ai',
    kind: overrides?.kind ?? 'text',
    scope: overrides?.scope ?? { kind: 'all' },
    progress,
    actions: overrides?.actions ?? {
      stop: progress.state === 'running',
      resume: progress.state === 'stopped' && progress.items.some(i => i.state === 'not_started'),
      retry: progress.state === 'stopped' && progress.items.some(i => i.state === 'failed'),
    },
  };
}

function createRecoveryFixture(options?: {
  readonly submitBatchId?: string;
  readonly initialLocalProgress?: BaseGenerationProgress;
}) {
  const progressByBatch = new Map<string, BaseGenerationProgress>();
  if (options?.submitBatchId && options.initialLocalProgress) {
    progressByBatch.set(options.submitBatchId, options.initialLocalProgress);
  }
  const stopCalls: string[] = [];
  const releaseCalls: string[] = [];
  const staleCalls: string[] = [];

  const rows: BaseWindowRow[] = Array.from({ length: 6 }, (_, idx) => ({
    rowId: `r${idx}`,
    version: 1,
    cells: { c0: `章节 ${idx + 1}`, c_ai: idx < 2 ? `摘要 ${idx + 1}` : null, c_ai_img: null },
    sources: { c_ai: null, c_ai_img: null },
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
    {
      id: 'c_ai_img',
      label: 'AI 封面图',
      type: 'image',
      width: 220,
      generation: {
        revision: 1,
        settings: {
          kind: 'image',
          inputColumnIds: ['c0'],
          template: '绘制 {{1}}',
          count: 1,
          shape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
        },
      },
    },
  ];

  const generation: BaseGenerationOperations = {
    configure: async () => ({ revision: 2 }),
    submit: async () => ({ status: 'started', batchId: options?.submitBatchId ?? 'batch_local_1' }),
    resume: async (_containerId, batchId) => ({ status: 'started', batchId }),
    retry: async (_containerId, batchId) => ({ status: 'started', batchId }),
    async progress(_containerId, batchId) {
      return (
        progressByBatch.get(batchId) ?? {
          state: 'finished',
          inFlightCount: 0,
          items: [],
        }
      );
    },
    async stop(_containerId, batchId) {
      stopCalls.push(batchId);
      const current = progressByBatch.get(batchId) ?? {
        state: 'running',
        inFlightCount: 2,
        items: makeRunningItems(),
      };
      const nextItems: BaseGenerationItem[] = current.items.map(item =>
        item.state === 'queued' ? { id: item.id, state: 'not_started' } : item
      );
      const inFlight = nextItems.filter(item => item.state === 'running').length;
      progressByBatch.set(batchId, {
        state: inFlight > 0 ? 'stopping' : 'stopped',
        inFlightCount: inFlight,
        items: nextItems,
      });
    },
    cancelItem: async () => {},
    async release(_containerId, batchId) {
      releaseCalls.push(batchId);
      progressByBatch.delete(batchId);
    },
    async stale(target) {
      staleCalls.push(target.columnId);
      return { rows: [], nextOffset: null };
    },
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
    releaseCalls,
    staleCalls,
    setProgress(batchId: string, progress: BaseGenerationProgress) {
      progressByBatch.set(batchId, progress);
    },
  };
}

function mountGridWithRecoverable(
  fixture: ReturnType<typeof createRecoveryFixture>,
  initialBatches: readonly BaseRecoverableGenerationBatch[]
) {
  const recoverable = shallowRef<readonly BaseRecoverableGenerationBatch[]>(initialBatches);
  const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () =>
      h(BaseGrid, {
        ref: gridRef,
        table: {
          source: fixture.source,
          containerId: 'tbl_rec',
          columnIds: fixture.columns.map(c => c.id),
        },
        columns: fixture.columns,
        recoverableGenerationBatches: recoverable.value,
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
    recoverable,
    unmount() {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    },
  };
}

describe('BaseGrid recoverableGenerationBatches 合并与交互', () => {
  it('传入 running 找回批次时：列头显示进度、格子显示生成中、进度条可用且列菜单可直接停止', async () => {
    const runningBatch = makeRecoverableBatch({ batchId: 'batch_rec_run' });
    const fixture = createRecoveryFixture();
    fixture.setProgress('batch_rec_run', runningBatch.progress);
    const { host, gridRef, unmount } = mountGridWithRecoverable(fixture, [runningBatch]);

    try {
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r2"] [data-generation-cell-state="running"]')).not.toBeNull();
      });

      // 进度条、列头进度角标与列头停止钮均生效
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(1);
      expect(host.querySelector('[data-generation-bar="true"]')?.textContent).toContain('2/6');
      expect(host.querySelector('[data-generation-header-progress="true"]')?.textContent).toContain('2/6');
      expect(host.querySelector('[data-generation-header-stop="c_ai"]')).not.toBeNull();
      expect(host.querySelector('[data-row-id="r4"] [data-generation-cell-state="queued"]')).not.toBeNull();

      // 打开列头菜单可见“停止当前生成”，点击即停止找回批次并切入 stopping
      const headerCell = host.querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c_ai"]')!;
      gridRef.value?.openColumnMenu('c_ai', headerCell);
      await nextTick();
      const menuStop = document.querySelector<HTMLElement>('.base-grid__menu-opt--gen-stop')!;
      expect(menuStop).not.toBeNull();
      menuStop.click();

      await vi.waitFor(() => {
        expect(fixture.stopCalls).toEqual(['batch_rec_run']);
        expect(
          host.querySelector('[data-generation-bar="true"]')?.getAttribute('data-generation-bar-state')
        ).toBe('stopping');
      });
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(1);
      expect(host.querySelector('[data-generation-bar="true"]')?.textContent).toContain(
        '正在停止，仍有 2 项待处理。'
      );
      expect(host.querySelector('[data-generation-header-stop="c_ai"]')).toBeNull();
    } finally {
      unmount();
    }
  });

  it('同一 batchId 同时存在于本页发起与找回列表时严格去重为一份，本页完成后自动收起并通知', async () => {
    const sharedProgress: BaseGenerationProgress = {
      state: 'running',
      inFlightCount: 2,
      items: makeRunningItems(),
    };
    const fixture = createRecoveryFixture({
      submitBatchId: 'batch_shared',
      initialLocalProgress: sharedProgress,
    });
    const { host, gridRef, recoverable, unmount } = mountGridWithRecoverable(fixture, []);

    try {
      await nextTick();

      // 全部记录的生成范围依赖已发布的行数。
      await vi.waitFor(() => expect(gridRef.value?.getTotalRecordCount()).toBe(6));
      // 本页发起批次 batch_shared
      gridRef.value?.openGenerationRunDialog(fixture.columns[1]);
      await nextTick();
      document.body.querySelector<HTMLInputElement>('[data-generation-scope="all"] input')?.click();
      await nextTick();
      document.body.querySelector<HTMLButtonElement>('[data-generation-rollout-submit="true"]')?.click();

      await vi.waitFor(() => {
        expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(1);
      });

      // 后端推送使同一 batchId 同时出现在 recoverableGenerationBatches 中
      recoverable.value = [
        makeRecoverableBatch({ batchId: 'batch_shared', progress: sharedProgress }),
      ];
      await nextTick();

      // 严格只有一条进度条和一个列头进度角标
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(1);
      expect(host.querySelectorAll('[data-generation-header-progress="true"]')).toHaveLength(1);

      // 本页批次 100% 完成后自动收起、释放后端批次并发出完成通知
      fixture.setProgress('batch_shared', {
        state: 'finished',
        inFlightCount: 0,
        items: Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, state: 'completed' })),
      });
      await vi.waitFor(() => {
        expect(showNotice).toHaveBeenCalledWith('「AI 摘要」生成完成 · 成功 6/6', 'info');
      });
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
      expect(fixture.releaseCalls).toContain('batch_shared');
      expect(host.querySelector('[data-generation-header-progress="true"]')).toBeNull();
      recoverable.value = [];
      await nextTick();
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
    } finally {
      unmount();
    }
  });

  it('找回批次结束后从 recoverableGenerationBatches 消失时，界面进度条、列头角标与格内状态全部清掉', async () => {
    const runningBatch = makeRecoverableBatch({ batchId: 'batch_rec_finish' });
    const fixture = createRecoveryFixture();
    fixture.setProgress('batch_rec_finish', runningBatch.progress);
    const { host, gridRef, recoverable, unmount } = mountGridWithRecoverable(fixture, [runningBatch]);

    try {
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r2"] [data-generation-cell-state="running"]')).not.toBeNull();
      });

      // 1. 未经本地操作，批次自然结束从属性里消失 → 界面全部清空
      const staleBefore = fixture.staleCalls.length;
      recoverable.value = [];
      await nextTick();

      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
      expect(host.querySelector('[data-generation-header="c_ai"]')).toBeNull();
      expect(host.querySelector('[data-row-id="r2"] [data-generation-cell-state="running"]')).toBeNull();
      await vi.waitFor(() => {
        expect(fixture.staleCalls.length).toBeGreaterThan(staleBefore);
      });

      // 2. 再次传入找回批次，经列菜单停止后进入本地跟进，再从属性里消失 → 同样彻底清掉
      const secondBatch = makeRecoverableBatch({ batchId: 'batch_rec_stop_clear' });
      fixture.setProgress('batch_rec_stop_clear', secondBatch.progress);
      recoverable.value = [secondBatch];
      await nextTick();

      const headerCell = host.querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c_ai"]')!;
      gridRef.value?.openColumnMenu('c_ai', headerCell);
      await nextTick();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--gen-stop')?.click();
      await vi.waitFor(() => {
        expect(
          host.querySelector('[data-generation-bar="true"]')?.getAttribute('data-generation-bar-state')
        ).toBe('stopping');
      });

      recoverable.value = [];
      await nextTick();

      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
      expect(host.querySelector('[data-generation-header="c_ai"]')).toBeNull();
      expect(host.querySelector('[data-row-id="r2"] [data-generation-cell-state="running"]')).toBeNull();
    } finally {
      unmount();
    }
  });

  it('不同列同时存在找回批次时各自展示进度条与列头状态，互不覆盖', async () => {
    const batchText = makeRecoverableBatch({ batchId: 'batch_text', columnId: 'c_ai', kind: 'text' });
    const batchImg = makeRecoverableBatch({
      batchId: 'batch_img',
      columnId: 'c_ai_img',
      kind: 'image',
      progress: {
        state: 'stopped',
        inFlightCount: 0,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'failed', reason: 'provider_rejected' },
          { id: 'r2', state: 'not_started' },
        ],
      },
    });
    const fixture = createRecoveryFixture();
    const { host, unmount } = mountGridWithRecoverable(fixture, [batchText, batchImg]);

    try {
      await nextTick();
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(2);
      expect(
        host.querySelector('[data-generation-header="c_ai"] [data-generation-header-progress="true"]')
      ).not.toBeNull();
      expect(
        host.querySelector('[data-generation-header="c_ai_img"] [data-generation-header-failed="true"]')
          ?.textContent?.trim()
      ).toBe('失败 1');
    } finally {
      unmount();
    }
  });
});
