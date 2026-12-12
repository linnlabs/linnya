import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { observePage } from '../../dev-recording/infrastructure/observePage.mjs';
import { sampleLongFrames } from '../../dev-recording/infrastructure/sampleLongFrames.mjs';
import { ProbeError, repoRoot } from '../definitions/probeContract.mjs';
import { computeFrameGaps, extractViteModuleUrls, roundPerfMs } from '../functions/perfRegression.mjs';
import { evaluate, evaluatePromise, waitFor } from '../infrastructure/cdpClient.mjs';
import { settlePage } from './probePage.mjs';

/**
 * 性能回归场景在开发态测量前需要经 Vite 服务端预先转换的模块入口。
 * 包含宿主文档窗格与 Markdown 表面，以及画布/Slides 插件入口（由 Vite 重写出的动态页面模块随之递归预热）。
 */
export function resolvePerfScenarioViteWarmupEntries(rootDir = repoRoot) {
  const normalizedRoot = rootDir.replaceAll('\\', '/');
  return [
    '/apps/renderer/app/layout/document/DocumentPane.vue',
    '/apps/renderer/app/plugins/builtin/surfaces/MarkdownDocumentSurface.vue',
    `/@fs/${normalizedRoot}/packages/plugins/canvas/src/renderer/index.ts`,
    `/@fs/${normalizedRoot}/packages/plugins/slides/src/renderer/index.ts`,
  ];
}

/**
 * 仅在 Node 侧向 Vite dev server 发起 HTTP GET 预请求并递归遍历同源 ESM 依赖，
 * 让 Vite 提前完成服务端模块转换与缓存填充；模块不进入 Renderer、不执行、不提前打开画布或 Slides。
 */
export async function warmupViteModules(viteUrl, entryUrls, {
  concurrency = 8,
  maxModules = 2000,
  fetchImpl = fetch,
} = {}) {
  const started = performance.now();
  const origin = new URL(viteUrl).origin;
  const visited = new Set();
  const queue = [];
  const entrySet = new Set();
  const entryResults = new Map();
  const failed = [];

  for (const rawUrl of entryUrls ?? []) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) continue;
    const normalized = new URL(rawUrl, origin);
    normalized.hash = '';
    const key = `${normalized.pathname}${normalized.search}`;
    if (visited.has(key)) continue;
    visited.add(key);
    entrySet.add(key);
    queue.push(key);
  }

  let transformedModules = 0;
  let cursor = 0;
  let inFlight = 0;
  const maxWorkers = Math.max(1, concurrency);

  async function processOne(modulePath) {
    const fullUrl = `${origin}${modulePath}`;
    const itemStart = performance.now();
    try {
      const response = await fetchImpl(fullUrl, {
        headers: { Accept: '*/*' },
      });
      const contentType = response.headers.get('content-type') ?? '';
      const body = await response.text();
      const itemMs = roundPerfMs(performance.now() - itemStart);
      if (entrySet.has(modulePath)) {
        entryResults.set(modulePath, { url: modulePath, status: response.status, ms: itemMs });
      }
      if (!response.ok) {
        failed.push({ url: modulePath, status: response.status });
        return;
      }
      transformedModules += 1;
      if (/(?:javascript|ecmascript)/iu.test(contentType)) {
        for (const childPath of extractViteModuleUrls(body, fullUrl, origin)) {
          if (visited.size >= maxModules) break;
          if (visited.has(childPath)) continue;
          visited.add(childPath);
          queue.push(childPath);
        }
      }
    } catch (error) {
      const itemMs = roundPerfMs(performance.now() - itemStart);
      if (entrySet.has(modulePath)) {
        entryResults.set(modulePath, { url: modulePath, status: 0, ms: itemMs });
      }
      failed.push({ url: modulePath, error: error instanceof Error ? error.message : String(error) });
    }
  }

  await new Promise(resolve => {
    const pump = () => {
      while (inFlight < maxWorkers && cursor < queue.length) {
        const modulePath = queue[cursor];
        cursor += 1;
        inFlight += 1;
        void processOne(modulePath).finally(() => {
          inFlight -= 1;
          pump();
        });
      }
      if (inFlight === 0 && cursor >= queue.length) resolve();
    };
    pump();
  });

  return {
    totalMs: roundPerfMs(performance.now() - started),
    transformedModules,
    discoveredModules: visited.size,
    capped: visited.size >= maxModules,
    failedCount: failed.length,
    ...(failed.length > 0 ? { failedSample: failed.slice(0, 10) } : {}),
    entries: [...entrySet].map(url => entryResults.get(url) ?? { url, status: 0, ms: null }),
  };
}

/**
 * 读取冷启动首帧、Navigation/Paint、`linnya:*` 性能标记/测量与启动期缓冲 LoAF。
 * 缓冲 LoAF 观察器读取后立即 disconnect，不留任何常驻录制或观察器。
 */
export async function collectRendererStartupSnapshot(cdp) {
  return evaluatePromise(cdp, `(async () => {
    const nav = performance.getEntriesByType('navigation')[0];
    const paints = Object.fromEntries(
      performance.getEntriesByType('paint').map(entry => [entry.name, entry.startTime]),
    );
    const marks = performance.getEntriesByType('mark')
      .filter(entry => entry.name.startsWith('linnya:'))
      .map(entry => ({ name: entry.name, startTimeMs: entry.startTime }));
    const measures = performance.getEntriesByType('measure')
      .filter(entry => entry.name.startsWith('linnya:'))
      .map(entry => ({ name: entry.name, startTimeMs: entry.startTime, durationMs: entry.duration }));

    const bufferedLoaf = await new Promise(resolve => {
      if (typeof PerformanceObserver === 'undefined'
        || !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) {
        resolve([]);
        return;
      }
      const captured = [];
      const observer = new PerformanceObserver(list => {
        for (const item of list.getEntries()) captured.push(item);
      });
      try {
        observer.observe({ type: 'long-animation-frame', buffered: true });
      } catch {
        resolve([]);
        return;
      }
      setTimeout(() => {
        try {
          for (const item of observer.takeRecords()) captured.push(item);
          observer.disconnect();
        } catch {
          // 页面正在卸载时忽略清理异常
        }
        resolve(captured.map(item => ({
          captureSource: 'buffered-startup',
          phase: 'startup',
          startTimeMs: item.startTime,
          durationMs: item.duration,
          blockingDurationMs: item.blockingDuration,
          scripts: Array.isArray(item.scripts) ? item.scripts.map(script => ({
            source: script.sourceURL,
            name: script.sourceFunctionName,
            invoker: script.invoker,
            invokerType: script.invokerType,
            durationMs: script.duration,
          })) : [],
        })));
      }, 0);
    });

    const pluginDiagnostics = globalThis.__LINNYA_RENDERER_PLUGIN_LOADER_DIAGNOSTICS__ ?? null;
    const pluginStartedMs = pluginDiagnostics?.startedAt ? Date.parse(pluginDiagnostics.startedAt) : NaN;
    const pluginCompletedMs = pluginDiagnostics?.completedAt ? Date.parse(pluginDiagnostics.completedAt) : NaN;
    return {
      perfObservabilityEnabled: window.electronAPI?.perfObservabilityEnabled === true,
      collectorPresent: typeof window.__LINNYA_PERF__ === 'object' && window.__LINNYA_PERF__ !== null,
      timeOrigin: performance.timeOrigin,
      nowMs: performance.now(),
      firstPaintMs: typeof paints['first-paint'] === 'number' ? paints['first-paint'] : null,
      fcpMs: typeof paints['first-contentful-paint'] === 'number' ? paints['first-contentful-paint'] : null,
      domInteractiveMs: typeof nav?.domInteractive === 'number' ? nav.domInteractive : null,
      domContentLoadedMs: typeof nav?.domContentLoadedEventEnd === 'number' ? nav.domContentLoadedEventEnd : null,
      loadEventEndMs: typeof nav?.loadEventEnd === 'number' ? nav.loadEventEnd : null,
      marks,
      measures,
      pluginLoader: pluginDiagnostics
        ? {
            status: pluginDiagnostics.status ?? null,
            entryCount: Array.isArray(pluginDiagnostics.entries) ? pluginDiagnostics.entries.length : null,
            loadedCount: Array.isArray(pluginDiagnostics.sync?.processedPluginIds)
              ? pluginDiagnostics.sync.processedPluginIds.length
              : null,
            failedCount: Array.isArray(pluginDiagnostics.sync?.failures)
              ? pluginDiagnostics.sync.failures.length
              : null,
            durationMs: Number.isFinite(pluginStartedMs) && Number.isFinite(pluginCompletedMs)
              ? Math.max(0, pluginCompletedMs - pluginStartedMs)
              : null,
          }
        : null,
      bufferedLoaf,
    };
  })()`, 10_000);
}

/** 读取统一性能收集口（window.__LINNYA_PERF__）的完整快照与阶段汇总。 */
export async function collectUnifiedPerfSnapshot(cdp) {
  return evaluate(cdp, `(() => {
    const enabled = window.electronAPI?.perfObservabilityEnabled === true;
    const api = window.__LINNYA_PERF__;
    if (!api || typeof api.getSnapshot !== 'function') {
      return { enabled, collectorPresent: false, snapshot: null, phaseSummary: [] };
    }
    return {
      enabled,
      collectorPresent: true,
      snapshot: api.getSnapshot(),
      phaseSummary: typeof api.getPhaseSummary === 'function' ? api.getPhaseSummary() : [],
    };
  })()`);
}

/**
 * 复用 dev-recording 既有的 LoAF 被动观察器与 V8 采样归因。
 * 仅在本次性能场景交互期间临时挂载，结束立即卸载且不落盘常驻录制文件。
 */
export async function startInteractiveLoafSession(cdp) {
  const requestedAt = Date.now();
  const longFrames = [];
  const events = [];
  const accept = ({ stream, origin, at, ...entry }) => {
    if (stream !== 'timing') return;
    if (typeof origin !== 'number' || typeof at !== 'number') return;
    const ms = origin + at - requestedAt;
    if (entry.kind === 'long-animation-frame') {
      longFrames.push({ ...entry, origin, at, ms, segment: 1 });
      return;
    }
    if (entry.kind === 'event') {
      events.push({
        name: entry.name ?? '',
        startTimeMs: roundPerfMs(at),
        durationMs: roundPerfMs(entry.duration),
        interactionId: entry.interactionId ?? 0,
      });
    }
  };

  const stopObserving = await observePage(cdp, accept, false);
  let sampler = null;
  let cpuSamplingEnabled = false;
  try {
    sampler = await sampleLongFrames(cdp, requestedAt);
    cpuSamplingEnabled = true;
  } catch {
    // 非关键归因：若当前运行时不支持 Profiler 采样，仍保留浏览器原生 LoAF 脚本归因。
    sampler = null;
  }

  let stopped = false;
  return {
    async stop() {
      if (stopped) return { longFrames: [], events: [], cpuSampling: { enabled: false, clockUncertaintyMs: null } };
      stopped = true;
      const disconnected = !cdp.connected;
      try {
        await stopObserving(disconnected);
      } catch {
        // 停止观察器失败不应阻塞采样回收
      }
      const cpuRows = [];
      let clockUncertaintyMs = null;
      if (sampler) {
        clockUncertaintyMs = roundPerfMs(sampler.clockUncertaintyMs);
        try {
          if (!disconnected) {
            await sampler.stop(longFrames, { append: row => cpuRows.push(row) });
          }
        } catch {
          // 忽略断开连接后的 Profiler 停止异常
        }
      }
      const functionsByFrame = new Map(cpuRows.map(row => [`${row.segment}/${row.at}`, row.functions]));
      return {
        longFrames: longFrames.map(frame => ({
          captureSource: 'dev-recording-observer',
          startTimeMs: frame.at,
          durationMs: frame.duration,
          blockingDurationMs: frame.blockingDuration,
          scripts: frame.scripts ?? [],
          functions: functionsByFrame.get(`${frame.segment}/${frame.at}`) ?? [],
        })),
        events,
        cpuSampling: {
          enabled: cpuSamplingEnabled,
          clockUncertaintyMs,
        },
      };
    },
  };
}

async function resolveClickPoint(cdp, { selector, treeItemName }) {
  const point = await evaluate(cdp, `(() => {
    let element = null;
    if (${JSON.stringify(Boolean(selector))}) {
      element = document.querySelector(${JSON.stringify(selector ?? '')});
    } else if (${JSON.stringify(Boolean(treeItemName))}) {
      const target = ${JSON.stringify(treeItemName ?? '')};
      const base = target.replace(/\\.[^.]+$/u, '');
      element = [...document.querySelectorAll('.tree-item .item-name')].find(node => {
        if (!node.checkVisibility()) return false;
        const text = (node.textContent ?? '').trim();
        return text === target || text === base;
      }) ?? null;
    }
    if (!element || !element.checkVisibility()) return { error: 'NOT_VISIBLE' };
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { error: 'EMPTY_RECT' };
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || (!element.contains(hit) && !hit.contains(element) && hit !== element)) {
      return { error: 'HIT_TEST_BLOCKED', blockedBy: hit?.outerHTML?.slice(0, 140) ?? null };
    }
    return { x, y };
  })()`);
  if (!point || point.error) {
    throw new ProbeError(
      point?.error === 'HIT_TEST_BLOCKED' ? 'HIT_TEST_BLOCKED' : 'NOT_VISIBLE',
      `性能测量目标不可点击：${selector ?? treeItemName}（${point?.error ?? 'UNKNOWN'}）`,
    );
  }
  return point;
}

async function dispatchTrustedClick(cdp, point) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp.send('Input.dispatchMouseEvent', {
      type,
      x: point.x,
      y: point.y,
      button: 'left',
      clickCount: 1,
    });
  }
}

/**
 * 复用既有冷进程首开/首动效采样法：派发真实 CDP 可信点击，同时在页面内记录 rAF 帧序列、
 * 目标元素首次可见时刻以及点击后 400ms 观察窗内的帧间隔。
 */
export async function measureTrustedClickAppearance(cdp, {
  selector,
  treeItemName,
  waitForSelector,
  requireAbsentBeforeClick = false,
  windowMs = 450,
  timeoutMs = 6_000,
}) {
  if (requireAbsentBeforeClick) {
    const alreadyPresent = await evaluate(cdp, `Boolean(document.querySelector(${JSON.stringify(waitForSelector)}))`);
    if (alreadyPresent) {
      throw new ProbeError('INVALID_STATE', `点击前目标舞台已挂载：${waitForSelector}`);
    }
  }
  const point = await resolveClickPoint(cdp, { selector, treeItemName });
  await evaluate(cdp, `(() => {
    const targetSelector = ${JSON.stringify(waitForSelector)};
    const frames = [];
    let clickMs = null;
    let appearedMs = null;
    let stopped = false;
    let frameId = 0;
    const phaseStartMs = performance.now();
    const onClick = event => {
      if (event.isTrusted && clickMs === null) clickMs = event.timeStamp;
    };
    document.addEventListener('click', onClick, true);
    const sample = timestamp => {
      if (stopped) return;
      frames.push(timestamp);
      if (clickMs !== null && appearedMs === null) {
        const node = document.querySelector(targetSelector);
        if (node && node.checkVisibility()) appearedMs = performance.now();
      }
      frameId = requestAnimationFrame(sample);
    };
    frameId = requestAnimationFrame(sample);
    globalThis.__linnyaProbePerfTracker = {
      status() {
        return {
          clickMs,
          appearedMs,
          elapsedAfterClickMs: clickMs === null ? 0 : performance.now() - clickMs,
        };
      },
      finish() {
        stopped = true;
        cancelAnimationFrame(frameId);
        document.removeEventListener('click', onClick, true);
        delete globalThis.__linnyaProbePerfTracker;
        return { phaseStartMs, phaseEndMs: performance.now(), clickMs, appearedMs, frames };
      },
    };
  })()`);

  let raw;
  try {
    // 预留约两帧建立基线 rAF 节拍，避免点击首帧缺前驱时间戳。
    await sleep(40);
    await dispatchTrustedClick(cdp, point);
    await waitFor(async () => {
      const status = await evaluate(cdp, 'globalThis.__linnyaProbePerfTracker?.status()');
      return status && status.clickMs !== null && status.appearedMs !== null && status.elapsedAfterClickMs >= windowMs;
    }, `性能测量目标出现：${waitForSelector}`, timeoutMs);
  } finally {
    raw = await evaluate(cdp, 'globalThis.__linnyaProbePerfTracker ? globalThis.__linnyaProbePerfTracker.finish() : null');
  }

  if (!raw || raw.clickMs === null || raw.appearedMs === null) {
    throw new ProbeError('TIMEOUT', `未捕获到可信点击或目标可见：${waitForSelector}`);
  }
  const framesMs = raw.frames.map(timestamp => timestamp - raw.clickMs);
  const gaps = computeFrameGaps(framesMs, { windowStartMs: 0, windowEndMs: 400 });
  return {
    appearedMs: roundPerfMs(Math.max(0, raw.appearedMs - raw.clickMs)),
    peakFrameGap400Ms: gaps.peakGapMs,
    p95FrameGap400Ms: gaps.p95GapMs,
    avgFrameGap400Ms: gaps.avgGapMs,
    frameCount: gaps.frameCount,
    phaseStartMs: roundPerfMs(raw.phaseStartMs),
    phaseEndMs: roundPerfMs(raw.phaseEndMs),
  };
}

/** 测量左侧栏按钮点击收放过渡期的 400ms 帧间隔与落定耗时。 */
export async function measureSidebarToggle(cdp, {
  buttonSelector = '.app-header-left .sidebar-toggle',
  windowMs = 450,
} = {}) {
  const point = await resolveClickPoint(cdp, { selector: buttonSelector });
  await evaluate(cdp, `(() => {
    const frames = [];
    let clickMs = null;
    let stopped = false;
    let frameId = 0;
    const phaseStartMs = performance.now();
    const onClick = event => {
      if (event.isTrusted && clickMs === null) clickMs = event.timeStamp;
    };
    document.addEventListener('click', onClick, true);
    const sample = timestamp => {
      if (stopped) return;
      frames.push(timestamp);
      frameId = requestAnimationFrame(sample);
    };
    frameId = requestAnimationFrame(sample);
    globalThis.__linnyaProbePerfTracker = {
      status() {
        return { clickMs, elapsedAfterClickMs: clickMs === null ? 0 : performance.now() - clickMs };
      },
      finish() {
        stopped = true;
        cancelAnimationFrame(frameId);
        document.removeEventListener('click', onClick, true);
        delete globalThis.__linnyaProbePerfTracker;
        return { phaseStartMs, phaseEndMs: performance.now(), clickMs, frames };
      },
    };
  })()`);

  let raw;
  let settled = false;
  let settleMs = null;
  try {
    await sleep(40);
    await dispatchTrustedClick(cdp, point);
    settled = await settlePage(cdp);
    settleMs = await evaluate(cdp, `(() => {
      const status = globalThis.__linnyaProbePerfTracker?.status();
      return status && status.clickMs !== null ? performance.now() - status.clickMs : null;
    })()`);
    await waitFor(async () => {
      const status = await evaluate(cdp, 'globalThis.__linnyaProbePerfTracker?.status()');
      return status && status.clickMs !== null && status.elapsedAfterClickMs >= windowMs;
    }, '侧栏过渡采样窗口', 3_000);
  } finally {
    raw = await evaluate(cdp, 'globalThis.__linnyaProbePerfTracker ? globalThis.__linnyaProbePerfTracker.finish() : null');
  }

  if (!raw || raw.clickMs === null) {
    throw new ProbeError('TIMEOUT', '未捕获到侧栏按钮的可信点击');
  }
  const framesMs = raw.frames.map(timestamp => timestamp - raw.clickMs);
  const gaps = computeFrameGaps(framesMs, { windowStartMs: 0, windowEndMs: 400 });
  return {
    settled,
    settleMs: roundPerfMs(settleMs),
    peakFrameGap400Ms: gaps.peakGapMs,
    p95FrameGap400Ms: gaps.p95GapMs,
    avgFrameGap400Ms: gaps.avgGapMs,
    frameCount: gaps.frameCount,
    phaseStartMs: roundPerfMs(raw.phaseStartMs),
    phaseEndMs: roundPerfMs(raw.phaseEndMs),
  };
}

/** 等候项目树展开后的空闲表面准备队列落定，避免后台预热与首开点击重叠。 */
export async function waitForSurfacePreparationSettled(cdp, {
  expectedPairs = [],
  timeoutMs = 3_500,
} = {}) {
  if (!expectedPairs.length) return { settled: true, matched: [] };
  const deadline = Date.now() + timeoutMs;
  let matched = [];
  while (Date.now() < deadline) {
    matched = await evaluate(cdp, `(() => {
      const api = window.__LINNYA_PERF__;
      if (!api || typeof api.getSamples !== 'function') return [];
      const samples = api.getSamples();
      return ${JSON.stringify(expectedPairs)}.filter(([owner, step]) =>
        samples.some(sample => sample.owner === owner && sample.step === step && typeof sample.durationMs === 'number'));
    })()`);
    if (matched.length === expectedPairs.length) {
      return { settled: true, matched };
    }
    await sleep(100);
  }
  return { settled: false, matched };
}

/** 点击侧栏对照 Markdown 文档并等待 Tiptap 编辑器可见，便于重开对比。 */
export async function switchToControlMarkdown(cdp, treeItemName) {
  const result = await measureTrustedClickAppearance(cdp, {
    treeItemName,
    waitForSelector: '.tiptap',
    requireAbsentBeforeClick: false,
    windowMs: 450,
    timeoutMs: 8_000,
  });
  await settlePage(cdp);
  return result;
}
