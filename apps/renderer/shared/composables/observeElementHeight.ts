import { watch, type Ref } from 'vue';

/**
 * 实测元素高度并跟随尺寸变化；目标卸载时归零。
 * 用 offsetHeight 而不是包围盒，进入/展开动画中的 transform 不影响测量结果。
 */
export function observeElementHeight(target: Ref<HTMLElement | null>, height: Ref<number>): () => void {
  let observer: ResizeObserver | null = null;
  const measure = (element: HTMLElement) => {
    height.value = element.offsetHeight;
  };
  watch(target, (element) => {
    observer?.disconnect();
    observer = null;
    height.value = 0;
    if (!element) return;
    measure(element);
    observer = new ResizeObserver(() => measure(element));
    observer.observe(element);
  });
  return () => observer?.disconnect();
}
