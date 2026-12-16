import { getCurrentScope, shallowRef } from 'vue';
import { useTimer } from '../../scheduling';

/** 反馈跟随按钮的作用域，异步请求返回前，虚拟列表可能已回收整行。 */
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

/** 剪贴板反馈只在对应按钮上停留两秒。多图列表可用图片地址标识刚复制的项。 */
export function useCopyFeedback<T>(idle: T) {
  const { feedback, show } = useActionFeedback(idle);
  return { feedback, show: (value: T) => show(value, 2_000) };
}
