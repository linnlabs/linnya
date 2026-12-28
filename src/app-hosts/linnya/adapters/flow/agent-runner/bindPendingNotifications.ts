import type { PendingNotification, PendingNotificationPort } from '@linnlabs/linnkit/runtime-kernel';

/** 每次前台执行独占对话队列。数据库只在事件与断点共同提交时结清，失败或重启后仍按原顺序取用。 */
export function bindPendingNotifications(read: (start: boolean) => readonly PendingNotification[]) {
  const claimed = new Set<string>();
  const pending = (start = false) => read(start).filter(item => !claimed.has(item.id));
  // 确认时已在 SQLite 落账，归还时数据库仍是待送达。两者都只需释放执行内的占用。
  function unlock(ids: readonly string[]) {
    for (const id of ids) claimed.delete(id);
  }
  const port: PendingNotificationPort = {
    claim() {
      const items = pending();
      for (const item of items) claimed.add(item.id);
      return items;
    },
    confirm: unlock,
    release: unlock,
  };
  return {
    port,
    startFences: () => pending(true).map(({ id, ...item }) => ({ ...item, notificationId: id })),
  };
}
