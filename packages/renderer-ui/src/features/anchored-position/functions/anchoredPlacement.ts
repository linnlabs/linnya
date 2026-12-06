import type { Placement } from '@floating-ui/dom';
import type { DropdownMotionDirection } from '../../select-menu/definitions/dropdownPanel';
import type { AnchoredAlign, AnchoredMotionStyle, AnchoredSide } from '../definitions/anchoredPosition';

export function toFloatingPlacement(side: AnchoredSide, align: AnchoredAlign): Placement {
  return align === 'center' ? side : `${side}-${align}`;
}

function readSide(value: string | undefined): AnchoredSide {
  switch (value) {
    case 'top':
    case 'bottom':
    case 'left':
    case 'right':
      return value;
    default:
      throw new Error(`Floating UI 返回了无法识别的 placement 方向：${String(value)}`);
  }
}

export function fromFloatingPlacement(placement: Placement): { side: AnchoredSide; align: AnchoredAlign } {
  const [side, alignment] = placement.split('-');
  return {
    side: readSide(side),
    align: alignment === 'start' || alignment === 'end' ? alignment : 'center',
  };
}

/** 下拉类浮层的入场方向：落在锚点上方时从下往上展开，其余都按向下展开。 */
export function anchoredMotionDirection(side: AnchoredSide): DropdownMotionDirection {
  return side === 'top' ? 'up' : 'down';
}

/** 沿锚点那条边，对齐方式对应的位置：上下两侧是横向的左中右，左右两侧是纵向的上中下。 */
const EDGE_POSITION: Readonly<Record<'horizontal' | 'vertical', Readonly<Record<AnchoredAlign, string>>>> = {
  horizontal: { start: 'left', center: 'center', end: 'right' },
  vertical: { start: 'top', center: 'center', end: 'bottom' },
};

/** 浮层在哪一侧，就从靠锚点的那条边进来：下方取 top、上方取 bottom、右侧取 left、左侧取 right。 */
const FACING_EDGE: Readonly<Record<AnchoredSide, string>> = {
  bottom: 'top',
  top: 'bottom',
  right: 'left',
  left: 'right',
};

/**
 * 按实际落点（翻转之后）给出入场的缩放原点与起始位移。
 * 不能在打开时按请求的方向选动效：翻转要等定位算完才知道，Transition 在挂载那一刻就选定了类名，
 * 菜单翻到按钮上方却按“向下”展开就是这么来的。变量随定位结果一起写到浮层上，首帧绘制前就位。
 */
export function anchoredMotionStyle(side: AnchoredSide, align: AnchoredAlign): AnchoredMotionStyle {
  const vertical = side === 'top' || side === 'bottom';
  const along = EDGE_POSITION[vertical ? 'horizontal' : 'vertical'][align];
  return {
    '--linnya-popup-origin': vertical ? `${along} ${FACING_EDGE[side]}` : `${FACING_EDGE[side]} ${along}`,
    '--linnya-popup-enter': `var(--popup-enter-${side === 'bottom' ? 'down' : side === 'top' ? 'up' : side})`,
  };
}

/** 右键菜单等以一个点为锚：零尺寸矩形，浮层从这个点展开。 */
export function createPointAnchor(clientX: number, clientY: number): { getBoundingClientRect(): DOMRect } {
  return { getBoundingClientRect: () => new DOMRect(clientX, clientY, 0, 0) };
}
