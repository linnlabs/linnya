/** 运行状态、审批等变化常在几毫秒内连着来；合并成一次检查。 */
const COALESCE_DELAY_MS = 50;

/**
 * 把不带内容的失效信号合并成一次检查。检查进行中来的信号在结束后补查一次，不并发读取。
 * 失败交给 `onFailure`，下一次信号照常再查。
 */
export function createCoalescedCheck(input: {
  readonly check: () => Promise<void>;
  readonly onFailure: (error: unknown) => void;
}): { readonly request: () => void; readonly stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let checking = false;
  let pending = false;
  let stopped = false;

  async function drain(): Promise<void> {
    checking = true;
    try {
      do {
        pending = false;
        await input.check().catch(input.onFailure);
      } while (pending && !stopped);
    } finally {
      checking = false;
    }
  }

  return {
    request() {
      if (stopped) return;
      if (checking) {
        pending = true;
        return;
      }
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void drain();
      }, COALESCE_DELAY_MS);
      timer.unref?.();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
