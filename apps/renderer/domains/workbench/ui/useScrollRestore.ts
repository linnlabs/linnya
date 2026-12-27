import { onBeforeUnmount, onMounted, type Ref } from 'vue';

/**
 * 返回页面时回到离开时的位置。内容分几次才到，首帧只有骨架，浏览器会把位置截到骨架底部，
 * 所以跟着第一个子元素变高补写，直到到位，或者用户自己接着操作。
 */
export function useScrollRestore(host: Readonly<Ref<HTMLElement | null>>, top: number) {
  let release: (() => void) | undefined;
  function stop(): void {
    release?.();
    release = undefined;
  }

  onMounted(() => {
    const element = host.value;
    const content = element?.firstElementChild;
    if (!element || !content || !top) return;
    element.scrollTop = top;
    let reached = element.scrollTop;
    if (reached >= top) return;
    const observer = new ResizeObserver(() => {
      element.scrollTop = top;
      reached = element.scrollTop;
      if (reached >= top) stop();
    });
    const listeners = new AbortController();
    release = () => {
      observer.disconnect();
      listeners.abort();
    };
    const options = { capture: true, passive: true, signal: listeners.signal };
    for (const type of ['wheel', 'pointerdown', 'keydown']) element.addEventListener(type, stop, options);
    // 写入位置也会触发滚动事件，只有偏离刚才实际到达的位置才表示用户接管了滚动。
    element.addEventListener('scroll', () => {
      if (element.scrollTop !== reached) stop();
    }, options);
    observer.observe(content);
  });
  onBeforeUnmount(stop);
  return { stop };
}
