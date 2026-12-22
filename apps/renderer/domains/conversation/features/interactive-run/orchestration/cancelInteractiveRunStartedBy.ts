import { isInteractiveRunBusy } from '../functions/interactiveRunTransitions';
import { useInteractiveRunStore } from '../store/interactiveRunStore';
import { cancelInteractiveRun, type CancelInteractiveRunDeps } from './cancelInteractiveRun';

/**
 * 只取消这个请求自己发起、仍在进行的前台运行。
 *
 * 批注、表格填写和插件任务持有的是“我发起的那一次”，而控制状态按对话存放：
 * 那一次已经结束，或同一对话已换成后来的运行时，什么都不取消。
 */
export async function cancelInteractiveRunStartedBy(
  conversationId: string,
  controller: AbortController,
  deps: CancelInteractiveRunDeps = {},
): Promise<boolean> {
  const store = useInteractiveRunStore();
  if (
    !store.isLatestTransport(conversationId, controller)
    || !isInteractiveRunBusy(store.snapshotFor(conversationId))
  ) return false;
  return cancelInteractiveRun(conversationId, deps);
}
