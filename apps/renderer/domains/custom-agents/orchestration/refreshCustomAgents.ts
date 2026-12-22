import { customAgentsClient } from '../adapters/customAgentsClient';
import { useCustomAgentsStore } from '../store/customAgentsStore';

let inFlight: Promise<void> | null = null;
let again = false;

/**
 * 重读全部自定义 Agent。推送连着到来时合并成一次补读，不并发；
 * 已经有列表时失败保留旧内容，首次读取失败切到 error 供用户重试。
 */
export function refreshCustomAgents(): Promise<void> {
  if (inFlight) {
    again = true;
    return inFlight;
  }
  const store = useCustomAgentsStore();
  store.markLoading();
  inFlight = (async () => {
    try {
      do {
        again = false;
        store.applyList(await customAgentsClient.list());
      } while (again);
    } catch (error: unknown) {
      console.warn('[custom-agents] 读取 Agent 列表失败', error);
      store.markError();
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
