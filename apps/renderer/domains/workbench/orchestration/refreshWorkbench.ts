import { readWorkbenchSummary } from '../adapters/workbenchClient';
import { useWorkbenchStore } from '../store/workbenchStore';

let inFlight: Promise<void> | null = null;
let again = false;

/** 重读汇总。正在读时再收到信号，只在这次读完后补读一次：不并发，也不漏掉最后一次变化。 */
export function refreshWorkbench(): Promise<void> {
  if (inFlight) {
    again = true;
    return inFlight;
  }
  const store = useWorkbenchStore();
  store.markLoading();
  inFlight = (async () => {
    do {
      again = false;
      try {
        store.applySummary(await readWorkbenchSummary());
      } catch (error: unknown) {
        console.warn('[workbench] 读取工作台失败', error);
        store.markError();
      }
      // 这次失败也不丢掉期间排队的补读：那个信号可能就是恢复。
    } while (again);
    inFlight = null;
  })();
  return inFlight;
}
