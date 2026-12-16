import type { WorkspaceNotificationOptions } from '@linnya/plugin-host-contract/renderer/workspaceRuntime';
import type { NotificationType } from '@linnya/renderer-ui';

export interface NotificationEntry {
  readonly id: number;
  readonly revision: number;
  readonly message: string;
  readonly type: NotificationType;
  readonly action: WorkspaceNotificationOptions['action'];
  readonly persistent: boolean;
  readonly recoveryKey?: string;
  readonly paused: boolean;
}

export const NOTIFICATION_LIMIT = 3;
export const NOTIFICATION_DURATION_MS: Record<NotificationType, number> = {
  success: 4_000,
  info: 4_000,
  warning: 8_000,
  error: 10_000,
};
