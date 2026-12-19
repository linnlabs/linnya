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
    try {
      do {
        again = false;
        store.applySummary(await readWorkbenchSummary());
      } while (again);
    } catch (error: unknown) {
      console.warn('[workbench] 读取工作台失败', error);
      store.markError();
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
