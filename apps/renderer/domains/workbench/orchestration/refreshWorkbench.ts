import { readWorkbenchSummary } from '../adapters/workbenchClient';
import { useWorkbenchStore } from '../store/workbenchStore';

let inFlight: Promise<void> | null = null;
let again = false;

/** 运行和文档变化可能影响当前窗口内的任一段，不能从汇总的最近三份产出推断。 */
export function refreshWorkbench(): Promise<void> {
  useWorkbenchStore().invalidateActivity();
  return refreshWorkbenchSummary();
}

/** 重读汇总。正在读时再收到信号，只在这次读完后补读一次：不并发，也不漏掉最后一次变化。 */
export function refreshWorkbenchSummary(): Promise<void> {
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
