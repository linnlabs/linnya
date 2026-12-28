import { watch, type Ref } from 'vue';

function observeElementDimension(
  target: Ref<HTMLElement | null>,
  dimension: Ref<number>,
  read: (element: HTMLElement) => number,
): () => void {
  let observer: ResizeObserver | null = null;
  const measure = (element: HTMLElement) => {
    dimension.value = read(element);
  };
  watch(target, element => {
    observer?.disconnect();
    observer = null;
    dimension.value = 0;
    if (!element) return;
    measure(element);
    observer = new ResizeObserver(() => measure(element));
    observer.observe(element);
  });
  return () => observer?.disconnect();
}

/**
 * 实测元素高度并跟随尺寸变化；目标卸载时归零。
 * 用 offsetHeight 而不是包围盒，进入/展开动画中的 transform 不影响测量结果。
 */
export function observeElementHeight(target: Ref<HTMLElement | null>, height: Ref<number>): () => void {
  return observeElementDimension(target, height, element => element.offsetHeight);
}

/**
 * 实测元素宽度并跟随尺寸变化；目标卸载时归零。
 * 用 offsetWidth 而不是包围盒，过渡动画中的 transform 不影响测量结果。
 */
export function observeElementWidth(target: Ref<HTMLElement | null>, width: Ref<number>): () => void {
  return observeElementDimension(target, width, element => element.offsetWidth);
}
