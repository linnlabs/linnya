import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import {
  assertPerfGatePassed,
  buildPerfRegressionReport,
  computeFrameGaps,
  computePerfStatistic,
  evaluatePerfBudgets,
  extractViteModuleUrls,
  PERF_REPORT_SCHEMA_VERSION,
  summarizeLoafEntries,
} from '../functions/perfRegression.mjs';
import { observeTree, readProcessTable, sameProcess, stopOwnedTree } from '../infrastructure/processTree.mjs';
import { warmupViteModules } from '../orchestration/probePerf.mjs';
import { executeProbeAcceptance, probeAcceptanceScenarios } from '../orchestration/runProbeAcceptance.mjs';

function makeBudgetEvaluation(budget, observedMs = null, sampleCount = observedMs === null ? 0 : 1) {
  const status = observedMs === null ? 'no-data' : (observedMs <= budget.limitMs ? 'pass' : 'fail');
  return {
    budget,
    sampleCount,
    medianMs: observedMs,
    p95Ms: observedMs,
    maxMs: observedMs,
    lastMs: observedMs,
    observedMs,
    status,
  };
}

const SAMPLE_BUDGETS = {
  startupFirstPaint: {
    id: 'startup.to-first-paint',
    owner: 'startup',
    step: 'to-first-paint',
    metric: 'startup-ms',
    statistic: 'median',
    limitMs: 300,
    description: '主窗口主题预生效到首帧提交揭示的启动耗时',
  },
  settingsOpen: {
    id: 'settings.modal-open',
    owner: 'settings',
    step: 'modal-open',
    metric: 'duration-ms',
    statistic: 'median',
    limitMs: 50,
    description: '冷启动后打开设置弹窗到可见的耗时',
  },
  sidebarToggle: {
    id: 'layout.sidebar-toggle',
    owner: 'layout',
    step: 'sidebar-toggle',
    metric: 'frame-max-ms',
    statistic: 'p95',
    limitMs: 33.4,
    description: '左侧栏展开/收起过渡期间的最大帧间隔',
  },
  canvasFirstOpen: {
    id: 'canvas.first-open',
    owner: 'plugin.canvas',
    step: 'open.first',
    metric: 'duration-ms',
    statistic: 'median',
    limitMs: 80,
    description: '冷启动后首次打开画布到首帧可见的耗时',
  },
  baseFirstOpen: {
    id: 'base.first-open',
    owner: 'plugin.base',
    step: 'open.first',
    metric: 'duration-ms',
    statistic: 'median',
    limitMs: 120,
    description: '首次打开多维表格文档至首窗数据可见的耗时',
  },
};

test('perf 场景已登记在 accept 列表中且所有声明的源码与夹具文件真实存在', () => {
  const perf = probeAcceptanceScenarios.perf;
  expect(perf).toBeDefined();
  expect(perf.evidence).toBe('desktop-perf');
  expect(typeof perf.run).toBe('function');
  const baseUrl = new URL('../orchestration/runProbeAcceptance.mjs', import.meta.url);
  for (const relativeFile of perf.files) {
    const resolved = fileURLToPath(new URL(relativeFile, baseUrl));
    expect(existsSync(resolved), `缺少登记文件 ${relativeFile}`).toBe(true);
  }
});

test('帧间隔统计与 LoAF 归因汇总去重、按阶段归类并保留脚本和函数归因', () => {
  expect(computePerfStatistic([10, 40, 20, 30], 'median')).toBe(25);
  expect(computePerfStatistic([10, 20, 30, 40, 100], 'p95')).toBe(100);
  expect(computePerfStatistic([10, 80, 30], 'max')).toBe(80);

  const gaps = computeFrameGaps([-16, 0, 16.5, 48.5, 65, 420, 500], { windowStartMs: 0, windowEndMs: 400 });
  expect(gaps.frameCount).toBe(7);
  expect(gaps.peakGapMs).toBe(355);
  expect(gaps.gapCount).toBe(5);

  const loaf = summarizeLoafEntries([
    {
      captureSource: 'buffered-startup',
      startTimeMs: 120.4,
      durationMs: 74.2,
      blockingDurationMs: 24.2,
      scripts: [{ source: 'http://127.0.0.1:5173/main.js', name: 'mountApp', duration: 48.1 }],
    },
    {
      // 同一帧在观察器中重复到达，但携带 V8 采样函数归因：应去重并合并归因。
      captureSource: 'dev-recording-observer',
      startTimeMs: 120.8,
      durationMs: 74.5,
      blockingDurationMs: 25.0,
      scripts: [{ source: 'http://127.0.0.1:5173/main.js', name: 'mountApp', duration: 48.1 }],
      functions: [{ name: 'patchChildren', source: 'vue.js', line: 120, column: 8, samples: 4 }],
    },
    {
      captureSource: 'dev-recording-observer',
      startTimeMs: 850,
      durationMs: 62.5,
      blockingDurationMs: 12.5,
      scripts: [],
      functions: [{ name: 'warmCanvas', source: 'plugin://canvas/index.js', line: 12, column: 2, samples: 3 }],
    },
  ], {
    phaseWindows: [
      { phase: 'startup', startMs: 0, endMs: 400 },
      { phase: 'canvas-first-open', startMs: 800, endMs: 1200 },
    ],
  });

  expect(loaf.count).toBe(2);
  expect(loaf.maxDurationMs).toBe(74.2);
  expect(loaf.totalBlockingDurationMs).toBe(37.5);
  expect(loaf.byPhase.startup).toEqual({ count: 1, maxDurationMs: 74.2, totalBlockingDurationMs: 25 });
  expect(loaf.byPhase['canvas-first-open']).toEqual({ count: 1, maxDurationMs: 62.5, totalBlockingDurationMs: 12.5 });
  expect(loaf.entries[0].functions).toEqual([
    { name: 'patchChildren', source: 'vue.js', line: 120, column: 8, samples: 4 },
  ]);
});

test('预算判定严格沿用 Host/插件预算定义：达标记 headroom，超预算明确给出哪一项与超出多少', () => {
  const passEval = evaluatePerfBudgets({
    collectorEvaluations: [
      makeBudgetEvaluation(SAMPLE_BUDGETS.startupFirstPaint, 61.2),
      makeBudgetEvaluation(SAMPLE_BUDGETS.settingsOpen, null, 0),
      makeBudgetEvaluation(SAMPLE_BUDGETS.sidebarToggle, null, 0),
      makeBudgetEvaluation(SAMPLE_BUDGETS.baseFirstOpen, null, 0),
    ],
    probeMeasurements: [
      { budgetId: 'settings.modal-open', samplesMs: [7.4] },
      { budgetId: 'layout.sidebar-toggle', samplesMs: [12.1, 16.8] },
      // 收集口已有样本的预算优先使用收集口真值，不能被场景补测覆盖。
      { budgetId: 'startup.to-first-paint', samplesMs: [999] },
      // 未在 Host/插件注册的虚构预算必须被忽略，不新定数字。
      { budgetId: 'invented.budget', samplesMs: [9999] },
    ],
    unbudgetedMetrics: [{ metric: 'startup.renderer.fcpMs', note: '未定义 FCP 预算' }],
  });

  expect(passEval.gate.state).toBe('passed');
  expect(passEval.budgets.evaluatedCount).toBe(3);
  expect(passEval.budgets.passedCount).toBe(3);
  expect(passEval.budgets.exceededCount).toBe(0);
  expect(passEval.budgets.noDataCount).toBe(1);
  expect(passEval.budgets.passed[0]).toMatchObject({
    id: 'startup.to-first-paint',
    source: 'collector',
    observedMs: 61.2,
    limitMs: 300,
    headroomMs: 238.8,
  });
  expect(passEval.budgets.passed[1]).toMatchObject({
    id: 'settings.modal-open',
    source: 'probe-scenario',
    observedMs: 7.4,
    limitMs: 50,
    headroomMs: 42.6,
  });
  expect(passEval.budgets.noData.map(item => item.id)).toEqual(['base.first-open']);
  expect(passEval.gate.summary).toContain('perf 门通过');
  expect(passEval.gate.summary).toContain('startup.to-first-paint 61.2ms/300ms');

  const failEval = evaluatePerfBudgets({
    collectorEvaluations: [
      makeBudgetEvaluation(SAMPLE_BUDGETS.startupFirstPaint, 342.5),
      makeBudgetEvaluation(SAMPLE_BUDGETS.canvasFirstOpen, null, 0),
    ],
    probeMeasurements: [
      { budgetId: 'canvas.first-open', samplesMs: [96.25] },
    ],
  });

  expect(failEval.gate.state).toBe('failed');
  expect(failEval.budgets.exceededCount).toBe(2);
  expect(failEval.budgets.exceeded).toEqual([
    expect.objectContaining({ id: 'startup.to-first-paint', observedMs: 342.5, limitMs: 300, overByMs: 42.5 }),
    expect.objectContaining({ id: 'canvas.first-open', observedMs: 96.25, limitMs: 80, overByMs: 16.25 }),
  ]);
  expect(failEval.gate.summary).toContain('startup.to-first-paint 342.5ms > 300ms（超 +42.5ms）');
  expect(failEval.gate.summary).toContain('canvas.first-open 96.25ms > 80ms（超 +16.25ms）');

  const emptyEval = evaluatePerfBudgets({
    collectorEvaluations: [makeBudgetEvaluation(SAMPLE_BUDGETS.startupFirstPaint, null, 0)],
  });
  expect(emptyEval.gate.state).toBe('failed');
  expect(emptyEval.gate.summary).toContain('未采集到任何可对照');
});

test('场景输出结构稳定；超预算时 perf 门断言失败、写清证据并仍执行进程清理', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'probe-perf-gate-'));
  try {
    const runWithBudgetEval = async (subdir, budgetEvaluation) => {
      const finishCalls = [];
      const evidenceDir = join(dir, subdir);
      const fakeScenarios = {
        perf: {
          evidence: 'desktop-perf',
          files: ['../acceptance/perf.scenario.mjs', '../functions/perfRegression.mjs'],
          async run(_test, evidence, { up, attachReport }) {
            const report = buildPerfRegressionReport({
              meta: {
                capturedAt: '2026-12-12T11:00:00.000Z',
                gitHead: 'deadbeef',
                mode: up.options.mode,
                window: up.options.window,
                viewport: up.viewport,
                platform: process.platform,
                arch: process.arch,
                pluginLoad: 'success',
              },
              startup: {
                readyMs: up.readyMs,
                stagesMs: up.startupStagesMs,
                renderer: { firstPaintMs: 120, fcpMs: 180, toFirstPaintMs: 60, marks: [], measures: [], pluginLoader: { status: 'success' } },
              },
              interactions: { settingsOpen: { appearedMs: 6.5 }, sidebarToggle: { first: { peakFrameGap400Ms: 11.2 } } },
              loaf: summarizeLoafEntries([]),
              observability: { enabled: true, collectorPresent: true, sampleCount: 3, owners: ['startup'], registeredBudgetCount: 2, phaseSummary: [] },
              budgetEvaluation,
            });
            evidence.json('perf-report', report);
            attachReport('perf', report);
            await evidence.check('统一性能收集口预算评估全部达标', () => assertPerfGatePassed(report));
          },
        },
      };

      const createAcceptance = name => ({
        name,
        async run(command) {
          if (command === 'up') {
            return {
              ok: true,
              readyMs: 1850,
              startupStagesMs: { vite: 300, electronIdentity: 80, cdpPort: 220, renderer: 110, desktopReady: 1140, electronTotal: 1550, total: 1850 },
              options: { mode: 'dev', window: 'hidden' },
              viewport: { width: 1400, height: 900 },
            };
          }
          if (command === 'shot') return { ok: true, artifacts: [] };
          return { ok: true };
        },
        async finish(options) {
          finishCalls.push(options);
          return { stopped: 42, cleanup: { signaled: 2, remaining: [] }, observed: 2, foregroundPids: [100] };
        },
      });

      const outcome = await executeProbeAcceptance(['perf'], {
        scenarios: fakeScenarios,
        createAcceptance,
        evidenceDirectory: evidenceDir,
      });
      const manifest = JSON.parse(readFileSync(outcome.manifest, 'utf8'));
      return { outcome, manifest, finishCalls };
    };

    const passing = await runWithBudgetEval('pass', evaluatePerfBudgets({
      collectorEvaluations: [makeBudgetEvaluation(SAMPLE_BUDGETS.startupFirstPaint, 58.4)],
    }));
    expect(passing.outcome.ok).toBe(true);
    expect(passing.outcome.perf.schemaVersion).toBe(PERF_REPORT_SCHEMA_VERSION);
    expect(passing.outcome.perf.gate.state).toBe('passed');
    expect(passing.manifest.checks).toEqual([{ name: '统一性能收集口预算评估全部达标', status: 'passed' }]);
    expect(passing.manifest.errors).toEqual([]);
    expect(passing.manifest.artifacts.map(item => item.label)).toEqual(['perf-report', 'cleanup']);
    expect(passing.finishCalls).toEqual([{ clean: true }]);

    const failing = await runWithBudgetEval('fail', evaluatePerfBudgets({
      collectorEvaluations: [makeBudgetEvaluation(SAMPLE_BUDGETS.startupFirstPaint, 385.5)],
    }));
    expect(failing.outcome.ok).toBe(false);
    expect(failing.outcome.error.code).toBe('PERF_BUDGET_EXCEEDED');
    expect(failing.outcome.error.message).toContain('startup.to-first-paint 385.5ms > 300ms（超 +85.5ms）');
    expect(failing.outcome.perf.gate.state).toBe('failed');
    expect(failing.manifest.checks).toHaveLength(1);
    expect(failing.manifest.checks[0].status).toBe('failed');
    expect(failing.manifest.checks[0].failure.kind).toBe('assertion');
    expect(failing.manifest.checks[0].failure.message).toContain('超 +85.5ms');
    expect(failing.manifest.artifacts.map(item => item.label)).toEqual(['perf-report', 'cleanup']);
    // 即使预算超标，finally 中的进程清理仍必须执行且报告零残留。
    expect(failing.finishCalls).toEqual([{ clean: false }]);
    const cleanupArtifact = failing.manifest.artifacts.find(item => item.label === 'cleanup');
    const cleanupPayload = JSON.parse(readFileSync(join(dir, 'fail', cleanupArtifact.path), 'utf8'));
    expect(cleanupPayload.cleanup.remaining).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Vite 服务端模块预热只遍历同源 ESM 依赖、忽略静态资源与外部协议并汇总冷编译耗时', async () => {
  const sampleJs = `
    import Vue from '/node_modules/.vite/deps/vue.js?v=1';
    import './child.js';
    export { helper } from '../shared/helper.js';
    const lazy = () => import('/packages/plugins/canvas/src/renderer/page/CanvasView.vue');
    import cssUrl from '/styles/a.css?url';
    import external from 'plugin://host/vue.js';
    import icon from '/icons/a.png';
  `;
  const extracted = extractViteModuleUrls(sampleJs, 'http://127.0.0.1:5176/apps/renderer/app/main.js');
  expect(extracted.sort()).toEqual([
    '/apps/renderer/app/child.js',
    '/apps/renderer/shared/helper.js',
    '/node_modules/.vite/deps/vue.js?v=1',
    '/packages/plugins/canvas/src/renderer/page/CanvasView.vue',
  ]);

  const seen = [];
  const routes = new Map([
    ['/entry.js', { type: 'application/javascript', body: "import '/dep.js'; const x = () => import('/lazy.js'); import '/missing.js';" }],
    ['/dep.js', { type: 'application/javascript', body: "import '/entry.js'; import '/style.css';" }],
    ['/lazy.js', { type: 'application/javascript', body: 'export const ok = 1;' }],
    ['/style.css', { type: 'text/css', body: '.a { color: red; }' }],
  ]);
  const server = createServer((req, res) => {
    seen.push(req.url);
    const hit = routes.get(req.url);
    if (!hit) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    res.setHeader('Content-Type', hit.type);
    res.end(hit.body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const result = await warmupViteModules(`http://127.0.0.1:${port}`, ['/entry.js'], { concurrency: 4 });
    expect(result.transformedModules).toBe(4);
    expect(result.failedCount).toBe(1);
    expect(result.capped).toBe(false);
    expect(result.entries).toEqual([expect.objectContaining({ url: '/entry.js', status: 200 })]);
    expect(seen.sort()).toEqual(['/dep.js', '/entry.js', '/lazy.js', '/missing.js', '/style.css']);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('真实子进程树停止后无残留进程', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60_000)'], {
    stdio: 'ignore',
  });
  try {
    const table = readProcessTable();
    const rootEntry = table.get(child.pid);
    assert.ok(rootEntry, '测试子进程应当出现在进程表');
    const owned = observeTree(rootEntry, table);
    const cleanup = await stopOwnedTree(rootEntry, owned, 500);
    expect(cleanup.remaining).toEqual([]);
    expect(sameProcess(rootEntry, readProcessTable())).toBe(false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }
});
