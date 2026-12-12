// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensureHostPerfBudgetsRegistered,
  getRendererPerfCollector,
  resetRendererPerfCollectorForTest,
  setPerfObservabilityEnabledOverrideForTest,
} from '@/shared/observability';
import {
  installLongTaskObserver,
  readStartupFirstPaintReadyAtMs,
  recordObservedLongTask,
  resetLongTaskObserverForTest,
  resolveLongTaskOwner,
  STARTUP_FIRST_PAINT_READY_MARK,
} from './installLongTaskObserver';

describe('installLongTaskObserver phase attribution', () => {
  beforeEach(() => {
    resetLongTaskObserverForTest();
    resetRendererPerfCollectorForTest();
    setPerfObservabilityEnabledOverrideForTest(true);
    ensureHostPerfBudgetsRegistered();
  });

  afterEach(() => {
    resetLongTaskObserverForTest();
    resetRendererPerfCollectorForTest();
    setPerfObservabilityEnabledOverrideForTest(null);
    vi.unstubAllGlobals();
    performance.clearMarks(STARTUP_FIRST_PAINT_READY_MARK);
  });

  it('首帧就绪前或起始早于首帧标记的长任务归属 startup，不计入 conversation.long-task', () => {
    expect(resolveLongTaskOwner({ entryStartTimeMs: 1067, startupReadyAtMs: null })).toBe('startup');
    expect(resolveLongTaskOwner({ entryStartTimeMs: 1067, startupReadyAtMs: 1164 })).toBe('startup');
    expect(resolveLongTaskOwner({ entryStartTimeMs: 1164, startupReadyAtMs: 1164 })).toBe('conversation');
    expect(resolveLongTaskOwner({ entryStartTimeMs: 2500, startupReadyAtMs: 1164 })).toBe('conversation');

    // 启动期 main.js 模块求值长任务：回调到达时即使首帧标记已写入，仍按 entry.startTime 归到 startup。
    const owner = recordObservedLongTask(
      { name: 'self', startTime: 1067.4, duration: 124.2 },
      { readStartupReadyAtMs: () => 1164.3, readConversationId: () => 'conv-1' },
    );
    expect(owner).toBe('startup');

    const collector = getRendererPerfCollector();
    const startupSamples = collector.getSamples({ owner: 'startup', step: 'long-task.main-thread', kind: 'long-task' });
    expect(startupSamples).toHaveLength(1);
    expect(startupSamples[0]).toMatchObject({
      owner: 'startup',
      step: 'long-task.main-thread',
      kind: 'long-task',
      timestampMs: 1067.4,
      durationMs: 124.2,
      details: { name: 'self', phase: 'startup' },
    });

    const convLongTaskBudget = collector
      .evaluateBudgets({ owner: 'conversation' })
      .find((entry) => entry.budget.id === 'conversation.long-task');
    expect(convLongTaskBudget?.status).toBe('no-data');
    expect(convLongTaskBudget?.sampleCount).toBe(0);
  });

  it('PerformanceObserver 异步派发时同时保留启动期长任务并将交互期长任务计入 conversation.long-task', () => {
    let observerCallback: ((list: { getEntries: () => Array<{ name: string; startTime: number; duration: number }> }) => void) | null = null;
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();

    class MockPerformanceObserver {
      static supportedEntryTypes = ['longtask'];
      constructor(callback: (list: { getEntries: () => Array<{ name: string; startTime: number; duration: number }> }) => void) {
        observerCallback = callback;
      }
      observe = observeSpy;
      disconnect = disconnectSpy;
    }

    vi.stubGlobal('PerformanceObserver', MockPerformanceObserver);

    let startupReadyAt: number | null = null;
    let activeConversationId: string | null = null;
    installLongTaskObserver({
      readStartupReadyAtMs: () => startupReadyAt,
      readConversationId: () => activeConversationId,
    });

    expect(observeSpy).toHaveBeenCalledWith({ entryTypes: ['longtask'] });
    expect(observerCallback).not.toBeNull();

    // 1. 首帧前产生的启动长任务（回调到达前首帧已落定，仍应归属 startup，不能丢弃）
    startupReadyAt = 1200;
    observerCallback?.({
      getEntries: () => [{ name: 'self', startTime: 1050, duration: 128 }],
    });

    // 2. 首帧后的对话交互长任务应归属 conversation 并参与 conversation.long-task 预算评估
    activeConversationId = 'conv-active';
    observerCallback?.({
      getEntries: () => [{ name: 'self', startTime: 3400, duration: 72 }],
    });

    const collector = getRendererPerfCollector();
    expect(collector.getSamples({ owner: 'startup', kind: 'long-task' })).toHaveLength(1);
    expect(collector.getSamples({ owner: 'conversation', kind: 'long-task' })).toEqual([
      expect.objectContaining({
        owner: 'conversation',
        step: 'long-task.main-thread',
        kind: 'long-task',
        timestampMs: 3400,
        durationMs: 72,
        details: expect.objectContaining({
          name: 'self',
          phase: 'main-thread',
          conversationId: 'conv-active',
        }),
      }),
    ]);

    const convLongTaskBudget = collector
      .evaluateBudgets({ owner: 'conversation' })
      .find((entry) => entry.budget.id === 'conversation.long-task');
    expect(convLongTaskBudget).toMatchObject({
      status: 'pass',
      sampleCount: 1,
      observedMs: 72,
    });

    resetLongTaskObserverForTest();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it('readStartupFirstPaintReadyAtMs 从 performance mark 读取首帧就绪时刻', () => {
    performance.clearMarks(STARTUP_FIRST_PAINT_READY_MARK);
    expect(readStartupFirstPaintReadyAtMs()).toBeNull();
    performance.mark(STARTUP_FIRST_PAINT_READY_MARK);
    const readyAt = readStartupFirstPaintReadyAtMs();
    expect(typeof readyAt).toBe('number');
    expect(readyAt).not.toBeNull();
  });
});
