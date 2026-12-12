export type NotificationType = 'info' | 'success' | 'warning' | 'error';
export type NotificationBarPosition = 'fixed' | 'container';

export interface NotificationBarProps {
  readonly visible?: boolean;
  readonly message: string;
  readonly type?: NotificationType;
  readonly right?: number;
  /** 定位方式：默认 `fixed` 贴窗口底角；`container` 时改为 `position: absolute` 贴最近定位容器底部。 */
  readonly position?: NotificationBarPosition;
}
