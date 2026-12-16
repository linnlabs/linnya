import type { WorkspaceNotificationOptions } from '@linnya/plugin-host-contract/renderer/workspaceRuntime';
import type { NotificationType } from '@linnya/renderer-ui';
import { NOTIFICATION_LIMIT, type NotificationEntry } from '../definitions/notification';

export function enqueueNotification(
  queue: readonly NotificationEntry[],
  suppressErrors: boolean,
  revision: number,
  message: string,
  type: NotificationType,
  { action, persistent, recoveryKey }: WorkspaceNotificationOptions,
): { queue: readonly NotificationEntry[]; id: number } {
  const key = type === 'error' ? recoveryKey : undefined;
  // 可恢复的报错按目标区分，同文的普通通知仍按操作合并。
  const previous = queue.find(item => key
    ? item.recoveryKey === key
    : !item.recoveryKey && item.type === type && item.message === message
      && item.action?.label === action?.label && item.action?.onClick === action?.onClick);
  // 重试时原因和操作可能改变。原位替换，保留焦点与候补顺序。
  if (previous && key) {
    const updated = { ...previous, revision, message, action };
    return { queue: queue.map(item => item === previous ? updated : item), id: previous.id };
  }
  // 保留项没有倒计时。重复报错时保持原位，避免把正在处理的通知移到候补区。
  if (previous?.persistent) return { queue, id: previous.id };
  const id = previous?.id ?? revision;
  const next = queue.filter(item => item !== previous);
  next.push({
    id, revision, message, type, action,
    paused: previous?.paused ?? false,
    persistent: type === 'error' && Boolean(persistent || recoveryKey),
    recoveryKey: key,
  });
  return { queue: trimNotifications(next, suppressErrors), id };
}

/** 停机时保留未处理的内容错误，但它们不占提醒的位置。恢复时重新计算空位。 */
export function trimNotifications(queue: readonly NotificationEntry[], suppressErrors: boolean) {
  const required = queue.filter(item => item.persistent).length;
  const available = suppressErrors ? NOTIFICATION_LIMIT : Math.max(0, NOTIFICATION_LIMIT - required);
  let discard = queue.length - required - available;
  // 待处理报错可以等空位，短提示只留最新几条，不排队补弹。
  return queue.filter(item => item.persistent || discard-- <= 0);
}

export function visibleNotifications(queue: readonly NotificationEntry[], suppressErrors: boolean) {
  return (suppressErrors ? queue.filter(item => item.type !== 'error') : queue).slice(0, NOTIFICATION_LIMIT);
}
