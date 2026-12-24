// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseGenerationItem,
  BaseGenerationOperations,
  BaseGenerationProgress,
  BaseGenerationScope,
  BaseGenerationStart,
  BaseRecoverableGenerationBatch,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { createApp, h, nextTick, ref, shallowRef, type ShallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { showNotice } from '../../../shared/testkit/workspaceNotifications';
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

const ROWS: readonly BaseWindowRow[] = Array.from({ length: 4 }, (_, idx) => ({
  rowId: `r${idx}`,
  version: 1,
  cells: { c0: `章节 ${idx + 1}`, c_ai: null, c_ai2: null },
  sources: { c_ai: null, c_ai2: null },
}));

const COLUMNS: readonly BaseGridColumn[] = [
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
    id: 'c_ai2',
    label: 'AI 标题',
    type: 'text',
    width: 240,
    generation: {
      revision: 1,
      settings: { kind: 'text', inputColumnIds: ['c0'], template: '拟标题 {{1}}' },
    },
  },
];

function runningProgress(): BaseGenerationProgress {
  return {
    state: 'running',
    inFlightCount: 1,
    items: ROWS.map((row, idx) => ({
      id: row.rowId,
      state: idx === 0 ? 'running' : 'queued',
    })),
  };
}

function completedItems(): BaseGenerationItem[] {
  return ROWS.map(row => ({ id: row.rowId, state: 'completed' }));
}

function completedProgress(): BaseGenerationProgress {
  return { state: 'finished', inFlightCount: 0, items: completedItems() };
}

function makeRecoverableBatch(
  batchId: string,
  columnId: string,
  progress: BaseGenerationProgress
): BaseRecoverableGenerationBatch {
  return {
    batchId,
    columnId,
    kind: 'text',
    scope: { kind: 'all' },
    progress,
    actions: {
      stop: progress.state === 'running',
      resume: progress.state === 'stopped' && progress.items.some(item => item.state === 'not_started'),
      retry: progress.state === 'stopped' && progress.items.some(item => item.state === 'failed'),
    },
  };
}

function createGenerationFixture(options?: {
  readonly initialProgress?: BaseGenerationProgress;
  readonly submitResult?: BaseGenerationStart;
  readonly stopProgress?: (progress: BaseGenerationProgress) => BaseGenerationProgress;
  readonly resumeProgress?: (progress: BaseGenerationProgress) => BaseGenerationProgress;
  readonly retryProgress?: (
    progress: BaseGenerationProgress,
    rowIds: readonly string[]
  ) => BaseGenerationProgress;
}) {
  const progressByBatch = new Map<string, BaseGenerationProgress>();
  const submitCalls: { readonly columnId: string; readonly scope: BaseGenerationScope }[] = [];
  const stopCalls: string[] = [];
  const resumeCalls: string[] = [];
  const retryCalls: { readonly batchId: string; readonly rowIds: readonly string[] }[] = [];
  const releaseCalls: string[] = [];
  let sequence = 0;

  const generation: BaseGenerationOperations = {
    configure: async () => ({ revision: 2 }),
    async submit(req) {
      submitCalls.push({ columnId: req.columnId, scope: req.scope });
      if (options?.submitResult) return options.submitResult;
      const batchId = `batch_${++sequence}`;
      progressByBatch.set(batchId, options?.initialProgress ?? runningProgress());
      return { status: 'started', batchId };
    },
    async resume(_containerId, batchId) {
      resumeCalls.push(batchId);
      const current = progressByBatch.get(batchId) ?? runningProgress();
      const next = options?.resumeProgress?.(current) ?? current;
      progressByBatch.set(batchId, next);
      return { status: 'started', batchId };
    },
    async retry(_containerId, batchId, rowIds) {
      retryCalls.push({ batchId, rowIds: [...rowIds] });
      const current = progressByBatch.get(batchId) ?? runningProgress();
      const next = options?.retryProgress?.(current, rowIds) ?? current;
      progressByBatch.set(batchId, next);
      return { status: 'started', batchId };
    },
    async progress(_containerId, batchId) {
      return progressByBatch.get(batchId) ?? completedProgress();
    },
    async stop(_containerId, batchId) {
      stopCalls.push(batchId);
      const current = progressByBatch.get(batchId) ?? runningProgress();
      const next =
        options?.stopProgress?.(current) ?? {
          state: 'stopped',
          inFlightCount: 0,
          items: current.items.map(item =>
            item.state === 'running' || item.state === 'queued'
              ? { id: item.id, state: 'not_started' as const }
              : item
          ),
        };
      progressByBatch.set(batchId, next);
    },
    cancelItem: async () => {},
    async release(_containerId, batchId) {
      releaseCalls.push(batchId);
    },
    async stale() {
      return { rows: [], nextOffset: null };
    },
  };

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v1', expectedLayoutRevision: 1 },
    generation,
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      return { start, rows: ROWS.slice(start, start + req.window.limit), nextCursor: null };
    },
    count: async () => ROWS.length,
    locate: async (_query, rowId) => {
      const idx = ROWS.findIndex(row => row.rowId === rowId);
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
    columns: COLUMNS,
    progressByBatch,
    submitCalls,
    stopCalls,
    resumeCalls,
    retryCalls,
    releaseCalls,
    setProgress(batchId: string, progress: BaseGenerationProgress) {
      progressByBatch.set(batchId, progress);
    },
  };
}

function mountGrid(
  fixture: ReturnType<typeof createGenerationFixture>,
  recoverable?: ShallowRef<readonly BaseRecoverableGenerationBatch[]>
) {
  const recoverableRef = recoverable ?? shallowRef<readonly BaseRecoverableGenerationBatch[]>([]);
  const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () =>
      h(BaseGrid, {
        ref: gridRef,
        table: {
          source: fixture.source,
          containerId: 'tbl_gen',
          columnIds: fixture.columns.map(column => column.id),
        },
        columns: fixture.columns,
        recoverableGenerationBatches: recoverableRef.value,
        prefetchEnabled: false,
      }),
  });
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key, fallback) => fallback,
  });
  mockViewportGeometry();
  app.mount(host);
  return {
    host,
    gridRef,
    recoverable: recoverableRef,
    unmount() {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    },
  };
}

async function submitAll(
  gridRef: ShallowRef<InstanceType<typeof BaseGrid> | null>,
  column: BaseGridColumn
): Promise<void> {
  await vi.waitFor(() => {
    expect(gridRef.value?.getTotalRecordCount()).toBe(ROWS.length);
  });
  gridRef.value?.openGenerationRunDialog(column);
  await vi.waitFor(() => {
    const button = document.body.querySelector<HTMLButtonElement>(
      '[data-generation-rollout-submit="true"]'
    );
    expect(button).not.toBeNull();
    expect(button?.disabled).toBe(false);
  });
  document.body.querySelector<HTMLInputElement>('[data-generation-scope="all"] input')?.click();
  await nextTick();
  document.body.querySelector<HTMLButtonElement>('[data-generation-rollout-submit="true"]')?.click();
  await vi.waitFor(() => {
    expect(document.body.querySelector('[data-generation-dialog="run"]')).toBeNull();
  });
}

async function submitSample(
  gridRef: ShallowRef<InstanceType<typeof BaseGrid> | null>,
  column: BaseGridColumn
): Promise<void> {
  await vi.waitFor(() => {
    expect(gridRef.value?.getTotalRecordCount()).toBe(ROWS.length);
  });
  gridRef.value?.openGenerationRunDialog(column);
  await vi.waitFor(() => {
    const button = document.body.querySelector<HTMLButtonElement>(
      '[data-generation-run-sample="true"]'
    );
    expect(button).not.toBeNull();
    expect(button?.disabled).toBe(false);
  });
  document.body.querySelector<HTMLButtonElement>('[data-generation-run-sample="true"]')?.click();
  await vi.waitFor(() => {
    expect(document.body.querySelector('[data-generation-dialog="run"]')).toBeNull();
  });
}

describe('BaseGrid AI 列生成结束反馈', () => {
  it('两列先后生成完成：两条通知都送到，不保留横条，后端两批都释放且不会被旧找回快照带回', async () => {
    const fixture = createGenerationFixture();
    const { host, gridRef, recoverable, unmount } = mountGrid(fixture);
    try {
      await nextTick();
      await submitAll(gridRef, fixture.columns[1]);
      await submitAll(gridRef, fixture.columns[2]);
      await vi.waitFor(() => {
        expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(2);
      });

      recoverable.value = [
        makeRecoverableBatch('batch_1', 'c_ai', runningProgress()),
        makeRecoverableBatch('batch_2', 'c_ai2', runningProgress()),
      ];
      await nextTick();

      // 两列在同一轮轮询中先后结束，两条通知都要送达，不能后一条盖掉前一条。
      fixture.setProgress('batch_1', completedProgress());
      fixture.setProgress('batch_2', {
        state: 'finished',
        inFlightCount: 0,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'completed' },
          { id: 'r2', state: 'completed' },
          { id: 'r3', state: 'skipped', reason: 'manual_value' },
        ],
      });
      await vi.waitFor(
        () => {
          expect(showNotice).toHaveBeenCalledTimes(2);
        },
        { timeout: 2500 }
      );
      expect(showNotice).toHaveBeenCalledWith('「AI 摘要」生成完成 · 成功 4/4', 'info');
      expect(showNotice).toHaveBeenCalledWith(
        '「AI 标题」生成完成 · 成功 3/4 · 已跳过 1 条',
        'info'
      );
      await vi.waitFor(() => {
        expect(fixture.releaseCalls).toEqual(expect.arrayContaining(['batch_1', 'batch_2']));
        expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
      });

      // 后端找回列表还留着旧快照时也不能把同一批重新带回横条。
      await nextTick();
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
      recoverable.value = [];
      await nextTick();
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
    } finally {
      unmount();
    }
  });

  it('有一条失败：横条留着可重试，重试成功后横条消失并发出完成通知', async () => {
    const fixture = createGenerationFixture({
      initialProgress: {
        state: 'finished',
        inFlightCount: 0,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'failed', reason: 'provider_rejected' },
          { id: 'r2', state: 'completed' },
          { id: 'r3', state: 'completed' },
        ],
      },
      retryProgress: current => ({
        state: 'finished',
        inFlightCount: 0,
        items: current.items.map(item =>
          item.state === 'failed' ? { id: item.id, state: 'completed' } : item
        ),
      }),
    });
    const { host, gridRef, unmount } = mountGrid(fixture);
    try {
      await nextTick();
      await submitAll(gridRef, fixture.columns[1]);
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-bar="true"]')).not.toBeNull();
      });
      expect(host.querySelector('[data-generation-bar-retry="true"]')).not.toBeNull();
      expect(showNotice).not.toHaveBeenCalled();
      expect(fixture.releaseCalls).toEqual([]);

      host.querySelector<HTMLButtonElement>('[data-generation-bar-retry="true"]')?.click();
      await vi.waitFor(() => {
        expect(showNotice).toHaveBeenCalledOnce();
      });
      expect(showNotice).toHaveBeenCalledWith('「AI 摘要」生成完成 · 成功 4/4', 'info');
      expect(fixture.retryCalls).toEqual([{ batchId: 'batch_1', rowIds: ['r1'] }]);
      await vi.waitFor(() => {
        expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
        expect(fixture.releaseCalls).toEqual(['batch_1']);
      });
    } finally {
      unmount();
    }
  });

  it('用户停止且还有未开始记录：横条留着并能继续生成', async () => {
    const fixture = createGenerationFixture({
      initialProgress: {
        state: 'running',
        inFlightCount: 1,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'running' },
          { id: 'r2', state: 'queued' },
          { id: 'r3', state: 'queued' },
        ],
      },
      resumeProgress: current => ({
        state: 'running',
        inFlightCount: 1,
        items: current.items.map(item =>
          item.state === 'not_started' ? { id: item.id, state: 'running' } : item
        ),
      }),
    });
    const { host, gridRef, unmount } = mountGrid(fixture);
    try {
      await nextTick();
      await submitAll(gridRef, fixture.columns[1]);
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-bar-stop="true"]')).not.toBeNull();
      });

      host.querySelector<HTMLButtonElement>('[data-generation-bar-stop="true"]')?.click();
      await vi.waitFor(() => {
        expect(
          host.querySelector('[data-generation-bar="true"]')?.getAttribute('data-generation-bar-state')
        ).toBe('stopped');
      });
      const continueButton = host.querySelector<HTMLButtonElement>(
        '[data-generation-bar-continue="true"]'
      );
      expect(continueButton).not.toBeNull();
      expect(continueButton?.textContent).toContain('继续生成剩余 3 条');
      expect(showNotice).not.toHaveBeenCalled();
      expect(fixture.releaseCalls).toEqual([]);

      continueButton?.click();
      await vi.waitFor(() => {
        expect(fixture.resumeCalls).toEqual(['batch_1']);
        expect(
          host.querySelector('[data-generation-bar="true"]')?.getAttribute('data-generation-bar-state')
        ).toBe('running');
      });
      expect(showNotice).not.toHaveBeenCalled();
      expect(fixture.releaseCalls).toEqual([]);
    } finally {
      unmount();
    }
  });

  it('试跑完成：横条留着且“生成其余记录”可用', async () => {
    const fixture = createGenerationFixture({ initialProgress: completedProgress() });
    const { host, gridRef, unmount } = mountGrid(fixture);
    try {
      await nextTick();
      await submitSample(gridRef, fixture.columns[1]);
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-bar="true"]')).not.toBeNull();
      });
      const rolloutButton = host.querySelector<HTMLButtonElement>(
        '[data-generation-bar-rollout="true"]'
      );
      expect(rolloutButton).not.toBeNull();
      expect(rolloutButton?.disabled).toBe(false);
      expect(showNotice).not.toHaveBeenCalled();
      expect(fixture.releaseCalls).toEqual([]);

      rolloutButton?.click();
      await vi.waitFor(() => {
        expect(document.body.querySelector('[data-generation-dialog="run"]')).not.toBeNull();
      });
    } finally {
      unmount();
    }
  });

  it('没有可生成的记录：只发通知，不保留横条', async () => {
    const fixture = createGenerationFixture({
      submitResult: {
        status: 'nothing_to_generate',
        items: [
          { id: 'r0', state: 'skipped', reason: 'manual_value' },
          { id: 'r1', state: 'skipped', reason: 'row_unavailable' },
        ],
      },
    });
    const { host, gridRef, unmount } = mountGrid(fixture);
    try {
      await nextTick();
      await submitAll(gridRef, fixture.columns[1]);
      await vi.waitFor(() => {
        expect(showNotice).toHaveBeenCalledOnce();
      });
      expect(showNotice).toHaveBeenCalledWith(
        '「AI 摘要」在所选范围内无可生成的记录（已跳过 2 条）。',
        'info'
      );
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
      expect(fixture.releaseCalls).toEqual([]);
    } finally {
      unmount();
    }
  });

  it('别处发起的找回批次：本页只查看时行为不变，不发通知也不替用户释放', async () => {
    const fixture = createGenerationFixture();
    const recoverable = shallowRef<readonly BaseRecoverableGenerationBatch[]>([
      makeRecoverableBatch('batch_other', 'c_ai', runningProgress()),
    ]);
    const { host, unmount } = mountGrid(fixture, recoverable);
    try {
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-bar="true"]')).not.toBeNull();
      });
      expect(showNotice).not.toHaveBeenCalled();
      expect(fixture.releaseCalls).toEqual([]);

      recoverable.value = [
        makeRecoverableBatch('batch_other', 'c_ai', completedProgress()),
      ];
      await nextTick();
      expect(host.querySelector('[data-generation-bar="true"]')).not.toBeNull();
      expect(showNotice).not.toHaveBeenCalled();
      expect(fixture.releaseCalls).toEqual([]);

      recoverable.value = [];
      await nextTick();
      expect(host.querySelectorAll('[data-generation-bar="true"]')).toHaveLength(0);
      expect(showNotice).not.toHaveBeenCalled();
      expect(fixture.releaseCalls).toEqual([]);
    } finally {
      unmount();
    }
  });
});
