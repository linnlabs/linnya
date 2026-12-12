// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HOST_PERF_BUDGETS,
  createPerfCollector,
  createRendererPerfObservabilityPort,
  ensureHostPerfBudgetsRegistered,
  formatPerfMarkName,
  formatPluginPerfOwner,
  getRendererPerfCollector,
  isValidPerfMarkName,
  isValidPerfOwner,
  isValidPerfStep,
  parsePerfMarkName,
  resetRendererPerfCollectorForTest,
  resolvePerfObservabilityEnabled,
  setPerfObservabilityEnabledOverrideForTest,
} from '../index';
import {
  PERF_OBSERVABILITY_WINDOW_ARGUMENT,
  shouldEnablePerfObservabilityForWindow,
} from '../../../../../src/shared/app-lifecycle/definitions/perfObservabilityWindowArgument';
import {
  clearRendererPerfObservabilityPortForTest,
  isRendererPerfObservabilityEnabled,
  markPluginPerf,
  recordPluginPerfSample,
  registerRendererPerfObservabilityPort,
  startPluginPerfSpan,
} from '@plugin/renderer/perfObservability';
import {
  isConversationPerfEnabled,
  publishConversationPerf,
} from '@/domains/conversation/shared/observability/conversationPerf';
import {
  hasRendererPlugin,
  registerRendererPlugin,
  unregisterRendererPluginContribution,
} from '@/app/plugins/registry';
import { CANVAS_PERF_BUDGETS } from '../../../../../packages/plugins/canvas/src/renderer/observability/canvasPerfBudgets';
import { SLIDES_PERF_BUDGETS } from '../../../../../packages/plugins/slides/src/renderer/observability/slidesPerfBudgets';
import { BASE_PERF_BUDGETS } from '../../../../../packages/plugins/base/src/renderer/observability/basePerfBudgets';
import { KNOWLEDGE_PERF_BUDGETS } from '../../../../../packages/plugins/knowledge/src/renderer/observability/knowledgePerfBudgets';

afterEach(() => {
  setPerfObservabilityEnabledOverrideForTest(null);
  clearRendererPerfObservabilityPortForTest();
  resetRendererPerfCollectorForTest();
});

describe('performance.mark / measure 命名约定', () => {
  it('生成并解析合法的 Host 与插件标记名称', () => {
    expect(formatPerfMarkName('startup', 'theme-applied')).toBe('linnya:startup:theme-applied');
    expect(formatPerfMarkName('surface-prep', 'prepare.canvas')).toBe('linnya:surface-prep:prepare.canvas');
    expect(formatPluginPerfOwner('canvas')).toBe('plugin.canvas');
    expect(formatPerfMarkName(formatPluginPerfOwner('canvas'), 'open.first')).toBe('linnya:plugin.canvas:open.first');

    expect(parsePerfMarkName('linnya:startup:to-first-paint')).toEqual({
      owner: 'startup',
      step: 'to-first-paint',
    });
    expect(parsePerfMarkName('linnya:plugin.slides:prepare-surface')).toEqual({
      owner: 'plugin.slides',
      step: 'prepare-surface',
    });
    expect(isValidPerfMarkName('linnya:conversation:history-load.ready')).toBe(true);
  });

  it('拒绝非法命名空间、归属者或步骤名', () => {
    expect(isValidPerfOwner('Startup')).toBe(false);
    expect(isValidPerfOwner('plugin.')).toBe(false);
    expect(isValidPerfOwner('plugin.Canvas')).toBe(false);
    expect(isValidPerfStep('bad step')).toBe(false);
    expect(isValidPerfStep('bad..step')).toBe(false);
    expect(isValidPerfStep('.leading')).toBe(false);
    expect(isValidPerfMarkName('other:startup:boot')).toBe(false);
    expect(isValidPerfMarkName('linnya:startup:a:b')).toBe(false);
    expect(() => formatPerfMarkName('BAD', 'step')).toThrow(/非法性能 owner/);
    expect(() => formatPerfMarkName('startup', 'bad:step')).toThrow(/非法性能 step/);
  });
});

describe('启用边界：仅开发与探针模式打开，正式版关闭', () => {
  it('按开发标志与探针窗口参数决定启用状态', () => {
    expect(resolvePerfObservabilityEnabled({ isDev: false, probeFlag: false })).toBe(false);
    expect(resolvePerfObservabilityEnabled({ isDev: true, probeFlag: false })).toBe(true);
    expect(resolvePerfObservabilityEnabled({ isDev: false, probeFlag: true })).toBe(true);

    expect(PERF_OBSERVABILITY_WINDOW_ARGUMENT).toBe('--linnya-perf-observability');
    expect(shouldEnablePerfObservabilityForWindow({})).toBe(false);
    expect(shouldEnablePerfObservabilityForWindow({ LINNYA_PROBE_WINDOW: 'hidden' })).toBe(true);
    expect(shouldEnablePerfObservabilityForWindow({ LINNYA_PERF_OBSERVABILITY: '1' })).toBe(true);
    expect(shouldEnablePerfObservabilityForWindow({ LINNYA_PERF_OBSERVABILITY: '0' })).toBe(false);
  });

  it('关闭状态下不挂载全局收集口、不写入采样、不触发原生 mark/measure', () => {
    const installGlobal = vi.fn();
    const mark = vi.fn();
    const measure = vi.fn();
    const collector = createPerfCollector({
      isEnabled: () => false,
      performanceApi: { mark, measure, clearMarks: vi.fn(), clearMeasures: vi.fn() },
      onInstallGlobal: installGlobal,
    });

    collector.installGlobal();
    expect(collector.recordSample({ owner: 'startup', step: 'to-first-paint', durationMs: 42 })).toBeNull();
    expect(collector.mark('startup', 'theme-applied')).toBeNull();
    expect(collector.measure('startup', 'to-first-paint', 'linnya:startup:theme-applied')).toBeNull();
    const span = collector.startSpan('surface-prep', 'prepare.document');
    expect(span.markStart).toBeNull();
    expect(span.end({ status: 'completed' })).toBeNull();

    expect(installGlobal).not.toHaveBeenCalled();
    expect(mark).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
    expect(collector.api.getSamples()).toEqual([]);
  });
});

describe('单一收集口、Span 计时与预算对照', () => {
  it('记录采样、按上限滚动、汇总阶段并按 median/p95/max 评估预算', () => {
    let now = 100;
    const mark = vi.fn();
    const clearMarks = vi.fn();
    const measure = vi.fn((_name: string) => ({ duration: 24.5 }) as PerformanceMeasure);
    const collector = createPerfCollector({
      isEnabled: () => true,
      nowMs: () => now,
      maxSamples: 5,
      performanceApi: { mark, measure, clearMarks, clearMeasures: vi.fn() },
    });

    collector.registerBudgets('startup', [
      {
        id: 'startup.to-first-paint',
        owner: 'startup',
        step: 'to-first-paint',
        metric: 'startup-ms',
        statistic: 'median',
        limitMs: 30,
        description: '首帧预算',
      },
    ]);
    collector.registerBudgets('plugin.canvas', [
      {
        id: 'canvas.open',
        owner: 'plugin.canvas',
        step: 'open.first',
        metric: 'duration-ms',
        statistic: 'p95',
        limitMs: 50,
        description: '首开预算',
      },
    ]);

    expect(collector.api.evaluateBudgets({ owner: 'startup' })[0]?.status).toBe('no-data');

    const span = collector.startSpan('startup', 'to-first-paint');
    expect(span.markStart).toBe('linnya:startup:to-first-paint.start.1');
    now = 124.5;
    expect(span.end({ theme: 'dark' })).toBe(24.5);
    expect(mark).toHaveBeenCalledWith('linnya:startup:to-first-paint.start.1');
    expect(mark).toHaveBeenCalledWith('linnya:startup:to-first-paint.end.1');
    expect(measure).toHaveBeenCalledWith(
      'linnya:startup:to-first-paint',
      'linnya:startup:to-first-paint.start.1',
      'linnya:startup:to-first-paint.end.1',
    );
    expect(clearMarks).toHaveBeenCalledTimes(2);

    collector.recordSample({ owner: 'plugin.canvas', step: 'open.first', durationMs: 40 });
    collector.recordSample({ owner: 'plugin.canvas', step: 'open.first', durationMs: 65 });
    const evaluations = collector.api.evaluateBudgets();
    const startupEval = evaluations.find((item) => item.budget.id === 'startup.to-first-paint');
    const canvasEval = evaluations.find((item) => item.budget.id === 'canvas.open');

    expect(startupEval?.status).toBe('pass');
    expect(startupEval?.observedMs).toBe(24.5);
    expect(canvasEval?.status).toBe('fail');
    expect(canvasEval?.p95Ms).toBe(65);

    const snapshot = collector.api.getSnapshot();
    expect(snapshot.enabled).toBe(true);
    expect(snapshot.sampleCount).toBe(3);
    expect(snapshot.owners).toEqual(['plugin.canvas', 'startup']);

    // 验证环形缓冲区上限（maxSamples=5）与按 owner 清理。
    for (let index = 0; index < 4; index += 1) {
      collector.recordSample({ owner: 'conversation', step: 'history-load.ready', kind: 'history-load', durationMs: 10 + index });
    }
    expect(collector.api.getSamples()).toHaveLength(5);
    collector.api.clear('conversation');
    expect(collector.api.getSamples({ owner: 'conversation' })).toEqual([]);
  });

  it('拒绝跨 owner 声明预算或重复预算 ID', () => {
    const collector = createPerfCollector({ isEnabled: () => true });
    expect(() => collector.registerBudgets('plugin.canvas', [
      {
        id: 'bad.owner',
        owner: 'startup',
        step: 'to-first-paint',
        metric: 'startup-ms',
        statistic: 'median',
        limitMs: 100,
        description: '越权归属',
      },
    ])).toThrow(/不一致/);
    expect(() => collector.registerBudgets('startup', [
      {
        id: 'dup',
        owner: 'startup',
        step: 'a',
        metric: 'startup-ms',
        statistic: 'median',
        limitMs: 100,
        description: '第一条',
      },
      {
        id: 'dup',
        owner: 'startup',
        step: 'b',
        metric: 'startup-ms',
        statistic: 'median',
        limitMs: 200,
        description: '重复 ID',
      },
    ])).toThrow(/重复的预算 id/);
  });

  it('Host 预算表与四个官方插件包内预算表归属清晰且无越界', () => {
    setPerfObservabilityEnabledOverrideForTest(true);
    ensureHostPerfBudgetsRegistered();

    for (const budget of HOST_PERF_BUDGETS) {
      expect(budget.owner.startsWith('plugin.')).toBe(false);
      expect(isValidPerfOwner(budget.owner)).toBe(true);
      expect(isValidPerfStep(budget.step)).toBe(true);
    }

    const pluginTables = [
      ['canvas', CANVAS_PERF_BUDGETS],
      ['slides', SLIDES_PERF_BUDGETS],
      ['base', BASE_PERF_BUDGETS],
      ['knowledge', KNOWLEDGE_PERF_BUDGETS],
    ] as const;

    for (const [pluginId, budgets] of pluginTables) {
      expect(budgets.length).toBeGreaterThan(0);
      for (const budget of budgets) {
        expect(budget.owner).toBe(`plugin.${pluginId}`);
        expect(isValidPerfStep(budget.step)).toBe(true);
        expect(budget.limitMs).toBeGreaterThan(0);
      }
    }

    expect(window.__LINNYA_PERF__?.getBudgets().length).toBe(HOST_PERF_BUDGETS.length);
  });
});

describe('非编辑器全局迁移与插件合同集成', () => {
  it('conversationPerf 写入统一收集口且不再挂载 window.__CONVERSATION_PERF__', () => {
    setPerfObservabilityEnabledOverrideForTest(true);
    expect(isConversationPerfEnabled()).toBe(true);

    publishConversationPerf({
      kind: 'history-load',
      phase: 'window-error',
      durationMs: 18.4,
      conversationId: 'conv-1',
      details: { stage: 'request' },
    });

    expect('__CONVERSATION_PERF__' in window).toBe(false);
    const sample = window.__LINNYA_PERF__?.getLastSample({ owner: 'conversation', kind: 'history-load' });
    expect(sample).toMatchObject({
      owner: 'conversation',
      step: 'history-load.window-error',
      kind: 'history-load',
      durationMs: 18.4,
      details: {
        stage: 'request',
        phase: 'window-error',
        conversationId: 'conv-1',
      },
    });

    // 关闭观测时彻底停止采集。
    resetRendererPerfCollectorForTest();
    setPerfObservabilityEnabledOverrideForTest(false);
    expect(isConversationPerfEnabled()).toBe(false);
    publishConversationPerf({ kind: 'long-task', phase: 'main-thread', durationMs: 88 });
    expect(window.__LINNYA_PERF__).toBeUndefined();
    expect(getRendererPerfCollector().getSamples()).toEqual([]);
  });

  it('插件 SDK 门面按 plugin.<id> 归属上报，未安装端口时安全空操作', () => {
    expect(isRendererPerfObservabilityEnabled()).toBe(false);
    expect(markPluginPerf('canvas', 'open.first')).toBeNull();
    expect(startPluginPerfSpan('canvas', 'open.first').end()).toBeNull();

    setPerfObservabilityEnabledOverrideForTest(true);
    registerRendererPerfObservabilityPort(createRendererPerfObservabilityPort());
    expect(isRendererPerfObservabilityEnabled()).toBe(true);

    recordPluginPerfSample('canvas', {
      step: 'open.first',
      durationMs: 36.2,
      details: { parked: true },
    });
    const recorded = window.__LINNYA_PERF__?.getLastSample({ owner: 'plugin.canvas' });
    expect(recorded).toMatchObject({
      owner: 'plugin.canvas',
      step: 'open.first',
      durationMs: 36.2,
      details: { parked: true },
    });
  });

  it('插件注册表随插件生命周期装配与撤销 performanceBudgets', () => {
    setPerfObservabilityEnabledOverrideForTest(true);
    const pluginId = 'fixture-perf-plugin';
    const contribution = {
      meta: {
        id: pluginId,
        name: 'Fixture Perf Plugin',
        version: '1.0.0',
        description: 'Fixture',
        developer: 'Test',
        builtin: false,
        required: false,
      },
      performanceBudgets: [
        {
          id: 'fixture.open',
          owner: `plugin.${pluginId}`,
          step: 'open.first',
          metric: 'duration-ms' as const,
          statistic: 'median' as const,
          limitMs: 60,
          description: '夹具首开预算',
        },
      ],
    };

    registerRendererPlugin(contribution);
    expect(getRendererPerfCollector().getBudgets(`plugin.${pluginId}`)).toHaveLength(1);

    unregisterRendererPluginContribution(pluginId, contribution);
    expect(getRendererPerfCollector().getBudgets(`plugin.${pluginId}`)).toHaveLength(0);

    // 越权声明宿主或其它插件预算时拒绝注册并完整回滚。
    expect(() => registerRendererPlugin({
      ...contribution,
      performanceBudgets: [
        {
          id: 'spoof.host',
          owner: 'startup',
          step: 'to-first-paint',
          metric: 'startup-ms',
          statistic: 'median',
          limitMs: 100,
          description: '越权预算',
        },
      ],
    })).toThrow(/不一致/);
    expect(hasRendererPlugin(pluginId)).toBe(false);
    expect(getRendererPerfCollector().getBudgets(`plugin.${pluginId}`)).toHaveLength(0);
  });
});
