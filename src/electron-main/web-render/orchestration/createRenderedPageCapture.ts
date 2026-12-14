import { errorToString as toErrorMessage, isRecord } from '@linnya/foundation';
import { WebPageRenderError, type WebPageRenderCaptureMetadata } from '../../../tools/web/webread/definitions/webPageRenderer';
import type { Logger } from '../../../shared/logger';
import {
  buildDomCaptureScript,
  buildReadinessSampleScript,
  buildScrollProbeScript,
  buildScrollStepScript,
} from '../../../tools/web/webread/render-capture/functions/buildRenderCaptureScripts';
import {
  parseBrowserCapturePayload,
  parseBrowserReadinessSample,
  parseBrowserScrollProbe,
} from '../../../tools/web/webread/render-capture/functions/parseRenderCaptureResult';
import type { BrowserCaptureWarning } from '../../../tools/web/webread/render-capture/definitions/renderCaptureContract';
import {
  assessRenderReadinessDetailed,
  RENDER_MAIN_GROWTH_MIN_CHARS,
  type RenderReadinessReason,
} from '../functions/assessRenderReadiness';

const READINESS_POLL_INTERVAL_MS = 200;
const READ_OUTER_HTML_SCRIPT = 'document.documentElement.outerHTML';
const READINESS_SCRIPT = buildReadinessSampleScript();
const SCROLL_PROBE_SCRIPT = buildScrollProbeScript();
const SCROLL_STEP_SCRIPT = buildScrollStepScript();

export function createRenderedPageCapture(options: {
  settleDelayMs: number;
  maxSettleDelayMs: number;
  maxScrollSteps: number;
  maxScrollTextChars: number;
  maxScrollDurationMs: number;
  scrollStepDelayMs: number;
  renderTimeoutMs: number;
  logger: Pick<Logger, 'warn'>;
  executeScript: (script: string, timeoutMessage: string) => Promise<unknown>;
  wait: (ms: number) => Promise<void>;
  dataRequestsInFlight: () => number;
  readNetworkActivity: (now: number) => {
    dataRequestsInFlight: number;
    sawDataRequest: boolean;
    dataQuietMs: number;
    pageLoadRequestsInFlight: number;
    pageLoadQuietMs: number;
  };
}) {
  const {
    settleDelayMs,
    maxSettleDelayMs,
    maxScrollSteps,
    maxScrollTextChars,
    maxScrollDurationMs,
    scrollStepDelayMs,
    renderTimeoutMs,
    logger,
    executeScript,
    wait,
    dataRequestsInFlight,
    readNetworkActivity,
  } = options;

  async function waitForRenderReadiness(
    timing: { readonly domReadyAt: number; readonly deadline: number },
  ): Promise<{
    readonly decision: 'ready' | 'app_shell_not_rendered';
    readonly reason: RenderReadinessReason | 'fallback';
    readonly sawMainTextField: boolean;
  }> {
    if (settleDelayMs > 0) {
      await wait(settleDelayMs);
    }

    let peakMainTextLength: number | undefined;
    let lastMainGrowthAt = Date.now();
    let previousEffectiveLength: number | undefined;
    let previousReadyState: string | undefined;
    let stableSamples = 0;
    let sawMainTextField = false;
    while (true) {
      const snapshot = await executeScript(READINESS_SCRIPT, `网页在 ${renderTimeoutMs}ms 内未响应就绪采样。`);
      if (isRecord(snapshot) && typeof snapshot['mainTextLength'] === 'number') {
        sawMainTextField = true;
      }
      const sample = parseBrowserReadinessSample(snapshot);
      if (!sample) return { decision: 'ready', reason: 'fallback', sawMainTextField: false };

      const now = Date.now();
      const effectiveMainLength = sample.mainTextLength;
      if (peakMainTextLength === undefined) {
        peakMainTextLength = effectiveMainLength;
        lastMainGrowthAt = now;
      } else if (effectiveMainLength >= peakMainTextLength + RENDER_MAIN_GROWTH_MIN_CHARS) {
        peakMainTextLength = effectiveMainLength;
        lastMainGrowthAt = now;
      }
      if (previousEffectiveLength === undefined || sample.readyState !== previousReadyState) {
        stableSamples = 0;
      } else if (effectiveMainLength < RENDER_MAIN_GROWTH_MIN_CHARS) {
        stableSamples = effectiveMainLength === previousEffectiveLength ? stableSamples + 1 : 0;
      } else {
        stableSamples = Math.abs(effectiveMainLength - previousEffectiveLength) < RENDER_MAIN_GROWTH_MIN_CHARS
          ? stableSamples + 1
          : 0;
      }
      previousEffectiveLength = effectiveMainLength;
      previousReadyState = sample.readyState;

      const assessment = assessRenderReadinessDetailed({
        sample,
        stableSamples,
        ...readNetworkActivity(now),
        ...(sawMainTextField ? { mainQuietMs: now - lastMainGrowthAt } : {}),
        sinceDomReadyMs: now - timing.domReadyAt,
        maxSettleDelayMs,
        deadlineReached: now >= timing.deadline,
      });
      if (assessment.decision !== 'wait') {
        return {
          decision: assessment.decision,
          reason: assessment.reason,
          sawMainTextField,
        };
      }
      const remainingMs = Math.max(0, timing.deadline - now);
      await wait(Math.min(READINESS_POLL_INTERVAL_MS, remainingMs));
    }
  }

  // 采集器随单次渲染任务创建。只传此前未受阻的主区字数，不跨进程保存第二份页面正文。
  let previouslyVisibleChars = 0;

  async function performBoundedScroll(
    taskDeadline: number,
    extractReserveMs: number,
  ): Promise<{ readonly lazyContentIncomplete: boolean }> {
    if (maxScrollSteps <= 0) return { lazyContentIncomplete: false };
    const maxBudgetDeadline = Math.max(Date.now(), taskDeadline - extractReserveMs);
    const scrollDeadline = Math.min(Date.now() + maxScrollDurationMs, maxBudgetDeadline);
    if (scrollDeadline - Date.now() < 150) return { lazyContentIncomplete: false };

    let current = parseBrowserScrollProbe(
      await executeScript(SCROLL_PROBE_SCRIPT, `网页在 ${renderTimeoutMs}ms 内未响应滚动探测。`).catch(() => null),
    );
    if (!current || current.accessBarrier || current.scrollHeight <= current.viewportHeight * 1.05 || current.atBottom) {
      return { lazyContentIncomplete: false };
    }
    if (current.mainTextLength >= maxScrollTextChars) {
      return { lazyContentIncomplete: true };
    }

    const firstWindow = current;
    let anyGrowth = false;
    let lastStepGrew = false;
    let stepsRun = 0;
    while (stepsRun < maxScrollSteps) {
      if (Date.now() >= scrollDeadline) {
        return { lazyContentIncomplete: anyGrowth && (!current.atBottom || lastStepGrew) };
      }
      const stepped = await executeScript(SCROLL_STEP_SCRIPT, `网页在 ${renderTimeoutMs}ms 内未响应滚动动作。`).catch(() => null);
      if (!parseBrowserScrollProbe(stepped)) {
        return { lazyContentIncomplete: false };
      }
      previouslyVisibleChars = Math.max(previouslyVisibleChars, current.mainTextLength);
      stepsRun += 1;

      const waitMs = Math.min(scrollStepDelayMs, Math.max(0, scrollDeadline - Date.now()));
      if (waitMs > 0) await wait(waitMs);
      const dataWaitDeadline = Math.min(Date.now() + 400, scrollDeadline);
      while (dataRequestsInFlight() > 0 && Date.now() < dataWaitDeadline) {
        await wait(Math.min(100, Math.max(0, dataWaitDeadline - Date.now())));
      }

      const next = parseBrowserScrollProbe(
        await executeScript(SCROLL_PROBE_SCRIPT, `网页在 ${renderTimeoutMs}ms 内未响应滚动后探测。`).catch(() => null),
      );
      if (!next || next.accessBarrier) return { lazyContentIncomplete: false };

      // 虚拟列表在原行节点上替换内容，高度和字数可以完全不变。回到原位置重新采集，
      // 保留可核实的起始窗口；最终访问屏障判定仍在当前页面执行。
      if (firstWindow.firstRow && next.firstRow && next.firstRow !== firstWindow.firstRow
        && next.scrollY !== firstWindow.scrollY && next.scrollHeight === firstWindow.scrollHeight) {
        await executeScript(buildScrollStepScript({ scrollToY: firstWindow.scrollY }), '虚拟列表未在时限内返回起始位置。');
        const remaining = Math.min(scrollStepDelayMs, Math.max(0, scrollDeadline - Date.now()));
        if (remaining > 0) await wait(remaining);
        return { lazyContentIncomplete: true };
      }
      const textDelta = next.mainTextLength - current.mainTextLength;
      const heightDelta = next.scrollHeight - current.scrollHeight;
      lastStepGrew = textDelta >= 40 || heightDelta >= 50;
      if (lastStepGrew) anyGrowth = true;
      current = next;

      if (current.mainTextLength >= maxScrollTextChars) {
        return { lazyContentIncomplete: anyGrowth || !current.atBottom };
      }
      // 这一步没有新内容不代表后面没有：进入视口才加载的区块可能在更下面。没到底就继续往下滚，
      // 仍受步数、时长与字数三重上限；到底且这一步没有新内容才结束。
      if (!lastStepGrew && current.atBottom && dataRequestsInFlight() === 0) {
        return { lazyContentIncomplete: false };
      }
    }
    return { lazyContentIncomplete: anyGrowth && (!current.atBottom || lastStepGrew) };
  }

  async function captureRenderedDocument(
    workerWarnings: readonly BrowserCaptureWarning[],
  ): Promise<{ readonly html: string; readonly capture?: WebPageRenderCaptureMetadata }> {
    let rawCapture: unknown;
    try {
      rawCapture = await executeScript(buildDomCaptureScript(previouslyVisibleChars), `网页在 ${renderTimeoutMs}ms 内未完成 DOM 提取。`);
    } catch (error: unknown) {
      if (error instanceof WebPageRenderError && (error.kind === 'render_timeout' || error.kind === 'aborted' || error.kind === 'total_timeout' || error.kind === 'unavailable' || error.kind === 'render_process_gone')) {
        throw error;
      }
      logger.warn('[web-render] 浏览器采集脚本执行失败，回退 outerHTML', error);
      return fallbackOuterHtml(workerWarnings);
    }

    if (typeof rawCapture === 'string') {
      return {
        html: rawCapture,
        ...(workerWarnings.length > 0 ? { capture: { warnings: [...workerWarnings] } } : {}),
      };
    }
    const payload = parseBrowserCapturePayload(rawCapture);
    if (!payload) {
      logger.warn('[web-render] 浏览器采集结果未通过 schema 校验，回退 outerHTML');
      return fallbackOuterHtml(workerWarnings);
    }

    const warnings: BrowserCaptureWarning[] = [...payload.warnings];
    for (const warning of workerWarnings) {
      if (!warnings.includes(warning)) warnings.push(warning);
    }
    const capture: WebPageRenderCaptureMetadata = {
      ...(payload.accessBarrier ? { accessBarrier: payload.accessBarrier } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(payload.inlinedFrameResources.length > 0
        ? { inlinedFrameResources: payload.inlinedFrameResources }
        : {}),
    };
    const hasCaptureMeta = Boolean(
      capture.accessBarrier
      || (capture.warnings && capture.warnings.length > 0)
      || (capture.inlinedFrameResources && capture.inlinedFrameResources.length > 0),
    );
    return {
      html: payload.html,
      ...(hasCaptureMeta ? { capture } : {}),
    };
  }

  async function fallbackOuterHtml(
    workerWarnings: readonly BrowserCaptureWarning[],
  ): Promise<{ readonly html: string; readonly capture?: WebPageRenderCaptureMetadata }> {
    let rawHtml: unknown;
    try {
      rawHtml = await executeScript(READ_OUTER_HTML_SCRIPT, `网页在 ${renderTimeoutMs}ms 内未完成 DOM 提取。`);
    } catch (error: unknown) {
      if (error instanceof WebPageRenderError) throw error;
      throw new WebPageRenderError('render_failed', `网页 DOM 提取失败：${toErrorMessage(error)}`);
    }
    if (typeof rawHtml !== 'string') {
      throw new WebPageRenderError('render_failed', '网页 DOM 提取没有返回 HTML 字符串。');
    }
    return {
      html: rawHtml,
      ...(workerWarnings.length > 0 ? { capture: { warnings: [...workerWarnings] } } : {}),
    };
  }

  return { waitForRenderReadiness, performBoundedScroll, captureRenderedDocument };
}
