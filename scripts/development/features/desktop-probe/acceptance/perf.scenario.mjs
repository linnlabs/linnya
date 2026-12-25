import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertPerfGatePassed,
  buildPerfRegressionReport,
  evaluatePerfBudgets,
  roundPerfMs,
  summarizeLoafEntries,
} from '../functions/perfRegression.mjs';
import { connectProbePage } from '../orchestration/probeClient.mjs';
import {
  collectRendererStartupSnapshot,
  collectUnifiedPerfSnapshot,
  measureSidebarToggle,
  measureTrustedClickAppearance,
  resolvePerfScenarioViteWarmupEntries,
  startInteractiveLoafSession,
  switchToControlMarkdown,
  waitForSurfacePreparationSettled,
  warmupViteModules,
} from '../orchestration/probePerf.mjs';

/**
 * 冷启动与首动效性能回归场景（默认隐藏窗口、隔离数据、结束无残留进程）。
 *
 * 采样覆盖：
 * 1. 冷启动各阶段耗时、首帧与 `linnya:startup:*` 标记/测量；
 * 2. 复用 dev-recording 的 LoAF 与 V8 采样函数归因（非长驻录制，场景结束立即卸载）；
 * 3. 设置弹窗冷开、左侧栏首次与二次收放、隔离项目内 Canvas/Slides 冷首开与二开；
 * 4. 对接 `window.__LINNYA_PERF__` 统一收集口与既有 Host/插件预算定义输出 perf 门结论。
 */
export async function perfScenario(test, evidence, { up, attachReport } = {}) {
  const { run, name } = test;
  assert.ok(up, 'perf 场景缺少启动上下文');
  assert.equal(up.options?.window, 'hidden', '性能回归场景必须在隐藏窗口模式运行');

  const { cdp } = await connectProbePage(name);
  const phaseWindows = [];
  let startupSnapshot;
  let viteWarmup = null;
  let interactiveLoaf = { longFrames: [], events: [], cpuSampling: { enabled: false, clockUncertaintyMs: null } };
  let settingsOpen = null;
  let sidebarFirst = null;
  let sidebarSecond = null;
  let markdownControlFirst = null;
  let canvasFirst = null;
  let canvasReopen = null;
  let slidesFirst = null;
  let slidesReopen = null;
  let surfacePrepWait = null;

  try {
    await evidence.check('冷启动隐藏窗口与统一性能观测层就绪', async () => {
      startupSnapshot = await collectRendererStartupSnapshot(cdp);
      assert.notEqual(up.pluginLoad, 'failed', 'Renderer 插件加载失败');
      assert.equal(startupSnapshot.perfObservabilityEnabled, true, '探针模式必须启用 perfObservabilityEnabled');
      assert.equal(startupSnapshot.collectorPresent, true, '探针模式必须挂载 window.__LINNYA_PERF__');
      assert.ok(
        startupSnapshot.marks.some(mark => mark.name === 'linnya:startup:theme-applied'),
        '缺少 linnya:startup:theme-applied 标记',
      );
      assert.ok(
        startupSnapshot.marks.some(mark => mark.name === 'linnya:startup:first-paint-ready'),
        '缺少 linnya:startup:first-paint-ready 标记',
      );
      assert.ok(
        startupSnapshot.measures.some(measure => measure.name === 'linnya:startup:to-first-paint'),
        '缺少 linnya:startup:to-first-paint 测量',
      );
      phaseWindows.push({ phase: 'startup', startMs: 0, endMs: startupSnapshot.nowMs });
    });

    // dev 模式下先在 Node 侧经 Vite 预热场景模块转换缓存，避免把 Vite 首次冷编译算成产品耗时；
    // 预热过程不加载进 Renderer、不打开画布或 Slides，也不计入产品预算。
    if (up.options?.mode === 'dev' && up.viteUrl) {
      viteWarmup = await warmupViteModules(up.viteUrl, resolvePerfScenarioViteWarmupEntries());
      const currentOrigin = (await run('eval', 'performance.timeOrigin')).value;
      assert.equal(currentOrigin, startupSnapshot.timeOrigin, 'Vite 服务端模块预热不应触发 Renderer 整页重载');
    }

    const loafSession = await startInteractiveLoafSession(cdp);
    try {
      await evidence.check('冷启动首动效测量：设置弹窗冷开与侧栏首次/二次收放', async () => {
        settingsOpen = await measureTrustedClickAppearance(cdp, {
          selector: '.settings-button',
          waitForSelector: '.settings-modal-overlay',
          requireAbsentBeforeClick: true,
        });
        phaseWindows.push({ phase: 'settings-open', startMs: settingsOpen.phaseStartMs, endMs: settingsOpen.phaseEndMs });
        await run('wait', '--settle');
        await run('press', 'Escape');
        await run('wait', '--selector', '.settings-modal-overlay', '--state', 'detached');

        sidebarFirst = await measureSidebarToggle(cdp);
        phaseWindows.push({ phase: 'sidebar-toggle-first', startMs: sidebarFirst.phaseStartMs, endMs: sidebarFirst.phaseEndMs });
        sidebarSecond = await measureSidebarToggle(cdp);
        phaseWindows.push({ phase: 'sidebar-toggle-second', startMs: sidebarSecond.phaseStartMs, endMs: sidebarSecond.phaseEndMs });
      });

      await evidence.check('隔离项目文档首开与二开测量（Canvas / Slides / Markdown 对照）且无 Renderer 错误', async () => {
        const fixture = await run('fixture', 'perf-regression');
        await run(
          'wait',
          '--expr',
          `[...document.querySelectorAll('.project-row-name')].some(node => node.textContent.trim() === ${JSON.stringify(fixture.projectName)})`,
        );
        const projectEnterStartMs = (await run('eval', 'performance.now()')).value;
        await run('dblclick', `text=${fixture.projectName}`);
        await run('wait', '--selector', '.project-nav-tabs [data-option-value="files"]');
        await run('click', '--selector', '.project-nav-tabs [data-option-value="files"]');
        await run(
          'wait',
          '--expr',
          `[...document.querySelectorAll('.tree-item .item-name')].some(node => { const text = node.textContent.trim(); return text === '画布' || text === '画布.canvas'; })`,
        );

        // 先打开对照 Markdown，再等空闲表面准备落定，保证首开对比口径一致。
        markdownControlFirst = await switchToControlMarkdown(cdp, '计划.md');
        phaseWindows.push({ phase: 'markdown-first-open', startMs: markdownControlFirst.phaseStartMs, endMs: markdownControlFirst.phaseEndMs });
        surfacePrepWait = await waitForSurfacePreparationSettled(cdp, {
          expectedPairs: [
            ['surface-prep', 'prepare.document'],
            ['plugin.canvas', 'prepare-surface'],
            ['plugin.slides', 'prepare-surface'],
          ],
          timeoutMs: 5_000,
        });
        const projectEnterEndMs = (await run('eval', 'performance.now()')).value;
        phaseWindows.push({ phase: 'project-enter-and-surface-prep', startMs: projectEnterStartMs, endMs: projectEnterEndMs });

        canvasFirst = await measureTrustedClickAppearance(cdp, {
          treeItemName: '画布.canvas',
          waitForSelector: '.canvas-stage canvas',
          requireAbsentBeforeClick: true,
        });
        phaseWindows.push({ phase: 'canvas-first-open', startMs: canvasFirst.phaseStartMs, endMs: canvasFirst.phaseEndMs });
        await switchToControlMarkdown(cdp, '计划.md');
        await sleep(250);
        canvasReopen = await measureTrustedClickAppearance(cdp, {
          treeItemName: '画布.canvas',
          waitForSelector: '.canvas-stage canvas',
          requireAbsentBeforeClick: true,
        });
        phaseWindows.push({ phase: 'canvas-reopen', startMs: canvasReopen.phaseStartMs, endMs: canvasReopen.phaseEndMs });
        await switchToControlMarkdown(cdp, '计划.md');
        await sleep(250);

        slidesFirst = await measureTrustedClickAppearance(cdp, {
          treeItemName: '演示稿.slides',
          waitForSelector: '.slide-stage canvas',
          requireAbsentBeforeClick: true,
        });
        phaseWindows.push({ phase: 'slides-first-open', startMs: slidesFirst.phaseStartMs, endMs: slidesFirst.phaseEndMs });
        await switchToControlMarkdown(cdp, '计划.md');
        await sleep(250);
        slidesReopen = await measureTrustedClickAppearance(cdp, {
          treeItemName: '演示稿.slides',
          waitForSelector: '.slide-stage canvas',
          requireAbsentBeforeClick: true,
        });
        phaseWindows.push({ phase: 'slides-reopen', startMs: slidesReopen.phaseStartMs, endMs: slidesReopen.phaseEndMs });
        await switchToControlMarkdown(cdp, '计划.md');

        const logs = await run('logs', '--level', 'error');
        assert.equal(logs.total, 0, JSON.stringify(logs.entries));
      });
    } finally {
      interactiveLoaf = await loafSession.stop();
    }

    const unified = await collectUnifiedPerfSnapshot(cdp);
    const collectorEvaluations = unified.snapshot?.evaluations ?? [];
    const probeMeasurements = [
      { budgetId: 'settings.modal-open', samplesMs: [settingsOpen?.appearedMs] },
      {
        budgetId: 'layout.sidebar-toggle',
        samplesMs: [sidebarFirst?.peakFrameGap400Ms, sidebarSecond?.peakFrameGap400Ms],
      },
      { budgetId: 'canvas.first-open', samplesMs: [canvasFirst?.appearedMs] },
      { budgetId: 'canvas.reopen', samplesMs: [canvasReopen?.appearedMs] },
      { budgetId: 'slides.first-open', samplesMs: [slidesFirst?.appearedMs] },
      { budgetId: 'slides.reopen', samplesMs: [slidesReopen?.appearedMs] },
    ];
    const unbudgetedMetrics = [
      { metric: 'startup.stagesMs', note: 'Host 未定义进程冷启动各阶段与 readyMs 总时长预算' },
      { metric: 'startup.renderer.fcpMs', note: 'Host 仅定义 startup.to-first-paint（300ms），未单独定义 FCP 预算' },
      { metric: 'loaf.count / loaf.maxDurationMs', note: 'Host 仅定义 conversation.long-task（100ms），未单独定义 LoAF 帧预算' },
      { metric: 'documents.markdown.firstOpen', note: 'Host 仅定义 surface-prep.document（250ms），未单独定义 Markdown 首次点击可见预算' },
      ...(viteWarmup !== null
        ? [{
            metric: 'viteWarmup.totalMs',
            note: '开发态 Vite 服务端模块首次冷编译预热耗时（仅在 Node 侧测量前预请求，不进入 Renderer，不计入产品预算）',
          }]
        : []),
    ];

    const budgetEvaluation = evaluatePerfBudgets({
      collectorEvaluations,
      probeMeasurements,
      unbudgetedMetrics,
    });

    const loafSummary = summarizeLoafEntries(
      [...(startupSnapshot?.bufferedLoaf ?? []), ...interactiveLoaf.longFrames],
      { phaseWindows },
    );

    const startupMeasure = startupSnapshot?.measures?.find(item => item.name === 'linnya:startup:to-first-paint') ?? null;
    const report = buildPerfRegressionReport({
      meta: {
        capturedAt: new Date().toISOString(),
        gitHead: up.gitHead ?? null,
        mode: up.options?.mode ?? 'dev',
        window: up.options?.window ?? 'hidden',
        viewport: up.viewport ?? null,
        platform: process.platform,
        arch: process.arch,
        pluginLoad: up.pluginLoad ?? 'success',
      },
      startup: {
        readyMs: roundPerfMs(up.readyMs),
        stagesMs: up.startupStagesMs ?? null,
        renderer: {
          firstPaintMs: roundPerfMs(startupSnapshot?.firstPaintMs),
          fcpMs: roundPerfMs(startupSnapshot?.fcpMs),
          domInteractiveMs: roundPerfMs(startupSnapshot?.domInteractiveMs),
          domContentLoadedMs: roundPerfMs(startupSnapshot?.domContentLoadedMs),
          loadEventEndMs: roundPerfMs(startupSnapshot?.loadEventEndMs),
          toFirstPaintMs: roundPerfMs(startupMeasure?.durationMs),
          marks: (startupSnapshot?.marks ?? []).map(item => ({
            name: item.name,
            startTimeMs: roundPerfMs(item.startTimeMs),
          })),
          measures: (startupSnapshot?.measures ?? []).map(item => ({
            name: item.name,
            startTimeMs: roundPerfMs(item.startTimeMs),
            durationMs: roundPerfMs(item.durationMs),
          })),
          pluginLoader: startupSnapshot?.pluginLoader ?? null,
        },
      },
      viteWarmup,
      interactions: {
        settingsOpen,
        sidebarToggle: {
          first: sidebarFirst,
          second: sidebarSecond,
        },
        surfacePreparation: surfacePrepWait,
        documents: {
          markdown: { firstOpen: markdownControlFirst },
          canvas: { firstOpen: canvasFirst, reopen: canvasReopen },
          slides: { firstOpen: slidesFirst, reopen: slidesReopen },
        },
        eventTimingsCount: interactiveLoaf.events.length,
      },
      loaf: {
        ...loafSummary,
        cpuSampling: interactiveLoaf.cpuSampling,
      },
      observability: {
        enabled: unified.enabled,
        collectorPresent: unified.collectorPresent,
        sampleCount: unified.snapshot?.sampleCount ?? 0,
        owners: unified.snapshot?.owners ?? [],
        registeredBudgetCount: unified.snapshot?.budgets?.length ?? 0,
        phaseSummary: (unified.phaseSummary ?? []).map(item => ({
          owner: item.owner,
          step: item.step,
          ...(item.kind !== undefined ? { kind: item.kind } : {}),
          count: item.count,
          avgDurationMs: roundPerfMs(item.avgDurationMs),
          maxDurationMs: roundPerfMs(item.maxDurationMs),
          lastDurationMs: roundPerfMs(item.lastDurationMs),
        })),
      },
      budgetEvaluation,
    });

    evidence.json('perf-report', report);
    attachReport?.('perf', report);

    await evidence.check('统一性能收集口预算评估全部达标', () => {
      assertPerfGatePassed(report);
    });
  } finally {
    cdp.close();
  }
}
