import type { RenderProcessGoneDetails } from 'electron';

const CRASH_INTERVAL_MS = 60_000;
const UNRESPONSIVE_GRACE_MS = 10_000;

interface RecoveryPorts {
  reload(): void;
  terminateHungRenderer(): void;
  notifyRecovered(): void;
  requestQuit(): void;
  askAfterCrash(signal: AbortSignal): Promise<'reload' | 'quit'>;
  askWhenHung(signal: AbortSignal): Promise<'wait' | 'reload'>;
}

/** 每个主窗口独立计数。进程已消失时可以自动重载，卡顿时只有用户能决定放弃当前输入。 */
export function createWindowRendererRecovery(ports: RecoveryPorts) {
  let lastCrash: number | undefined;
  let awaitingPaint = false;
  let terminatingHungRenderer = false;
  let disposed = false;
  let hangTimer: ReturnType<typeof setTimeout> | undefined;
  let hangPrompt: AbortController | undefined;
  let crashPrompt: AbortController | undefined;

  function reload() {
    awaitingPaint = true;
    ports.reload();
  }

  function responsive() {
    clearTimeout(hangTimer);
    hangTimer = undefined;
    hangPrompt?.abort();
    hangPrompt = undefined;
  }

  function unresponsive() {
    if (disposed || hangTimer || hangPrompt || crashPrompt || terminatingHungRenderer) return;
    hangTimer = setTimeout(() => {
      hangTimer = undefined;
      const prompt = new AbortController();
      hangPrompt = prompt;
      void ports.askWhenHung(prompt.signal).then(choice => {
        // 系统框撤回时也会返回按钮结果，不能执行旧页面的选择。
        if (prompt.signal.aborted) return;
        hangPrompt = undefined;
        if (choice === 'wait') {
          // 同一次卡死不一定再发事件，让仍在等待的用户有机会改变决定。
          unresponsive();
          return;
        }
        // 卡死的页面可能无法响应普通导航。等进程退出事件统一重载，避免触发两次。
        terminatingHungRenderer = true;
        ports.terminateHungRenderer();
      });
    }, UNRESPONSIVE_GRACE_MS);
  }

  function offerReload() {
    if (disposed || crashPrompt) return;
    const prompt = new AbortController();
    crashPrompt = prompt;
    void ports.askAfterCrash(prompt.signal).then(choice => {
      if (prompt.signal.aborted) return;
      crashPrompt = undefined;
      if (choice === 'quit') ports.requestQuit();
      else reload();
    });
  }

  return {
    responsive,
    unresponsive,
    offerReload,
    rendererGone(reason: RenderProcessGoneDetails['reason'], preparingExit: boolean) {
      responsive();
      const requested = terminatingHungRenderer;
      terminatingHungRenderer = false;
      if (disposed || preparingExit || reason === 'clean-exit') return;
      if (requested) {
        reload();
        return;
      }

      const now = performance.now();
      const repeated = lastCrash !== undefined && now - lastCrash < CRASH_INTERVAL_MS;
      lastCrash = now;
      if (repeated) offerReload();
      else reload();
    },
    firstPaintReady() {
      if (disposed || !awaitingPaint) return;
      awaitingPaint = false;
      ports.notifyRecovered();
    },
    dispose() {
      disposed = true;
      responsive();
      crashPrompt?.abort();
    },
  };
}
