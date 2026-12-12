import { getCurrentScope, shallowRef } from 'vue';
import { useTimer } from '@linnya/renderer-ui';

/** 复制和转存的反馈只属于当前消息行。虚拟列表可能在剪贴板或转存请求完成前已卸载这行。 */
export function useActionFeedback<T>(idle: T) {
  const scope = getCurrentScope();
  const feedback = shallowRef<T>(idle);
  const timer = useTimer();

  function resetAfter(delayMs: number) {
    if (!scope?.active) return;
    timer.start(() => { feedback.value = idle; }, delayMs);
  }

  function show(value: T, delayMs?: number) {
    if (!scope?.active) return;
    feedback.value = value;
    // 转存从开始时就显示状态，等请求完成后才知道成功或失败提示要保留多久。
    if (delayMs === undefined) timer.cancel();
    else resetAfter(delayMs);
  }

  return { feedback, show, resetAfter };
}
