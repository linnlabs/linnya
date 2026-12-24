import type { PopoverInset } from '../../popover';

export type DropdownMotionDirection = 'up' | 'down';

export interface DropdownPanelProps {
  readonly show: boolean;
  /**
   * 只给自己用 CSS 摆位置的面板：在触发点上方（`up`）还是下方，从那条边的中点展开。
   * 绑了 useAnchoredPosition 样式的面板以定位结果为准，不必再传。
   */
  readonly direction?: DropdownMotionDirection;
  /** 外沿档位：放一行行选项用 `list`，放自绘内容用 `content`。不传时没有内边距，由里面的整块内容自己铺满。 */
  readonly inset?: PopoverInset;
}

export interface DropdownTransitionProps {
  /**
   * 只播放退场。给“定位容器 + 里面的菜单”这种两层结构的外层用：里面的菜单表面挂载时自己播入场，
   * 外层再播一次会叠成两层缩放；而外层被 v-if 拿掉时里面的退场来不及播，所以退场交给外层。
   */
  readonly leaveOnly?: boolean;
}

/** 调用方只依赖公开动作，不依赖 Vue SFC 的推断实例或内部状态。 */
export interface DropdownActions {
  open(event?: Event): void;
  close(): void;
  closeAndFocus(): void;
}
