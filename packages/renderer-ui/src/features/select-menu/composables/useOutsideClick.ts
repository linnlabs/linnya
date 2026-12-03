import { onBeforeUnmount, onMounted } from 'vue';

interface UseOutsideClickOptions {
  /** 点击目标是否属于这个浮层（面板、触发器、Teleport 出去的子菜单等）。 */
  isInside: (target: Node) => boolean;
  onOutside: () => void;
}

/**
 * 点击浮层以外的地方时关闭。
 *
 * 只认浮层出现之后才开始的按压（pointerdown 或 keydown）。打开浮层的那次点击（或回车、空格）
 * 在挂载前就已经按下，它的 click 冒泡到 document 时监听已经挂上，不能当成点了外面；
 * 在挂载时的按下开菜单、松手晚一些的情况也一样。不用定时器猜“这次点击什么时候结束”。
 * 代价是挂载后没有任何按压、由代码直接调用的 element.click() 不会关闭浮层。
 */
export function useOutsideClick({ isInside, onOutside }: UseOutsideClickOptions): void {
  let pressedSinceMount = false;

  const markPressed = (): void => {
    pressedSinceMount = true;
  };

  const handleClick = (event: MouseEvent): void => {
    if (!pressedSinceMount) return;
    const target = event.target;
    if (!(target instanceof Node) || isInside(target)) return;
    onOutside();
  };

  onMounted(() => {
    // 捕获阶段记录：业务在冒泡阶段 stopPropagation 不影响判断。
    document.addEventListener('pointerdown', markPressed, true);
    document.addEventListener('keydown', markPressed, true);
    document.addEventListener('click', handleClick);
  });

  onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', markPressed, true);
    document.removeEventListener('keydown', markPressed, true);
    document.removeEventListener('click', handleClick);
  });
}
