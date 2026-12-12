/**
 * 主窗口首帧揭示状态机。
 *
 * 主窗口以 show: false 创建，避免 HTML/CSS/Vue 完成首帧前先露出空白或错误底色。
 * 正常启动等待 Renderer 在 onNextPaint 后发出首帧就绪信号立即揭示；
 * 同时保留 ready-to-show 短兜底、绝对超时兜底与加载失败兜底，防止异常情况下窗口永久不可见。
 */

export interface WindowFirstPaintRevealTimers {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof globalThis.setTimeout>;
  clearTimeout(handle: ReturnType<typeof globalThis.setTimeout>): void;
}

export interface WindowFirstPaintRevealControllerOptions {
  readonly showWindow: (params: { readonly focus: boolean }) => void;
  readonly readyToShowFallbackMs?: number;
  readonly hardFallbackMs?: number;
  readonly timers?: WindowFirstPaintRevealTimers;
}

export interface WindowFirstPaintRevealController {
  readonly isRevealed: () => boolean;
  readonly markFirstPaintReady: () => void;
  readonly markReadyToShow: () => void;
  readonly markLoadFailed: () => void;
  readonly requestReveal: () => void;
  readonly dispose: () => void;
}

const DEFAULT_READY_TO_SHOW_FALLBACK_MS = 1_200;
const DEFAULT_HARD_FALLBACK_MS = 5_000;

export function createWindowFirstPaintRevealController(
  options: WindowFirstPaintRevealControllerOptions,
): WindowFirstPaintRevealController {
  const timers: WindowFirstPaintRevealTimers = options.timers ?? {
    setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
    clearTimeout: (handle) => globalThis.clearTimeout(handle),
  };
  const readyToShowFallbackMs = options.readyToShowFallbackMs ?? DEFAULT_READY_TO_SHOW_FALLBACK_MS;
  const hardFallbackMs = options.hardFallbackMs ?? DEFAULT_HARD_FALLBACK_MS;

  let revealed = false;
  let disposed = false;
  let readyToShowSeen = false;
  let focusOnReveal = false;
  let readyToShowTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let hardFallbackTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  const clearTimers = () => {
    if (readyToShowTimer !== null) {
      timers.clearTimeout(readyToShowTimer);
      readyToShowTimer = null;
    }
    if (hardFallbackTimer !== null) {
      timers.clearTimeout(hardFallbackTimer);
      hardFallbackTimer = null;
    }
  };

  const revealOnce = () => {
    if (revealed || disposed) return;
    revealed = true;
    clearTimers();
    const shouldFocus = focusOnReveal;
    focusOnReveal = false;
    options.showWindow({ focus: shouldFocus });
  };

  hardFallbackTimer = timers.setTimeout(revealOnce, hardFallbackMs);

  return {
    isRevealed: () => revealed,
    markFirstPaintReady: () => {
      revealOnce();
    },
    markReadyToShow: () => {
      if (revealed || disposed) return;
      readyToShowSeen = true;
      if (focusOnReveal) {
        // 用户已在启动阶段显式激活应用，且页面已完成首次绘制，直接呈现并聚焦。
        revealOnce();
        return;
      }
      if (readyToShowTimer === null) {
        readyToShowTimer = timers.setTimeout(revealOnce, readyToShowFallbackMs);
      }
    },
    markLoadFailed: () => {
      revealOnce();
    },
    requestReveal: () => {
      if (disposed) return;
      if (revealed) {
        options.showWindow({ focus: true });
        return;
      }
      focusOnReveal = true;
      if (readyToShowSeen) {
        revealOnce();
      }
    },
    dispose: () => {
      disposed = true;
      clearTimers();
    },
  };
}
