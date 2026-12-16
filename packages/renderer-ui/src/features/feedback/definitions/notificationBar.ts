export type NotificationType = 'info' | 'success' | 'warning' | 'error';
export type NotificationBarPosition = 'fixed' | 'container' | 'stack';

export interface NotificationBarProps {
  readonly visible?: boolean;
  readonly message: string;
  readonly type?: NotificationType;
  readonly actionLabel?: string;
  readonly right?: number;
  /** 离底边的距离；不给时沿用所选定位方式的默认值。用于避开底部常驻控件。 */
  readonly bottom?: number;
  /** 定位方式：默认 `fixed` 贴窗口底角；`container` 时改为 `position: absolute` 贴最近定位容器底部，`stack` 由外层通知区定位。 */
  readonly position?: NotificationBarPosition;
}
