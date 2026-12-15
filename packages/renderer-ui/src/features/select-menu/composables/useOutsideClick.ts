import { onBeforeUnmount, onMounted } from 'vue';

interface UseOutsideClickOptions {
  /** 点击目标是否属于这个浮层（面板、触发器、Teleport 出去的子菜单等）。 */
  isInside: (target: Node) => boolean;
  onOutside: () => void;
}

/**
 * 点击或右键点击浮层以外的地方时关闭。
 *
 * 只认浮层出现之后才开始的按压（pointerdown 或 keydown）。打开浮层的那次点击（或回车、空格）
 * 在挂载前就已经按下，它的 click 冒泡到 document 时监听已经挂上，不能当成点了外面；
 * 在挂载时的按下开菜单、松手晚一些的情况也一样。不用定时器猜“这次点击什么时候结束”。
 * 代价是挂载后没有任何按压、由代码直接调用的 element.click() 不会关闭浮层。
 *
 * 右键只派发 contextmenu，不派发 click；不单独听的话，右键打开别的菜单时旧浮层会留在原处叠着。
 */
export function useOutsideClick({ isInside, onOutside }: UseOutsideClickOptions): void {
  let pressedSinceMount = false;

  const markPressed = (): void => {
    pressedSinceMount = true;
  };

  const handleOutsidePress = (event: MouseEvent): void => {
    if (!pressedSinceMount) return;
    if (!(event.target instanceof Node)) return;
    // 按派发时的事件路径判断，不只看 target：浮层里的按钮常在自己的点击处理里当场换掉
    // （查看 → 编辑、展开 → 收起），点击冒泡到 document 时它已离开 DOM，只看 target 会误判成点了外面。
    if (event.composedPath().some(node => node instanceof Node && isInside(node))) return;
    onOutside();
  };

  onMounted(() => {
    // 捕获阶段记录：业务在冒泡阶段 stopPropagation 不影响判断。
    document.addEventListener('pointerdown', markPressed, true);
    document.addEventListener('keydown', markPressed, true);
    document.addEventListener('click', handleOutsidePress);
    // 打开新菜单的一方常在自己的节点上拦下 contextmenu，捕获阶段才收得到。
    document.addEventListener('contextmenu', handleOutsidePress, true);
  });

  onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', markPressed, true);
    document.removeEventListener('keydown', markPressed, true);
    document.removeEventListener('click', handleOutsidePress);
    document.removeEventListener('contextmenu', handleOutsidePress, true);
  });
}
