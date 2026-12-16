import type { WorkspaceNotificationOptions } from '@linnya/plugin-host-contract/renderer/workspaceRuntime';
import type { NotificationType } from '@linnya/renderer-ui';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import type { NotificationEntry } from '../definitions/notification';
import { enqueueNotification, trimNotifications, visibleNotifications } from '../functions/notificationQueue';

export const useNotificationStore = defineStore('notification', () => {
  const queue = shallowRef<readonly NotificationEntry[]>([]);
  const suppressErrors = ref(false);
  const visible = computed(() => visibleNotifications(queue.value, suppressErrors.value));
  const errorRevision = ref(0);
  let revision = 0;

  function show(message: string, type: NotificationType = 'info', options: WorkspaceNotificationOptions = {}) {
    if (suppressErrors.value && type === 'error') return;
    const next = enqueueNotification(queue.value, suppressErrors.value, ++revision, message, type, options);
    queue.value = next.queue;
    if (type === 'error') errorRevision.value = revision;
    return next.id;
  }

  function hide(id: number): void {
    queue.value = queue.value.filter(item => item.id !== id);
  }

  function setPaused(id: number, paused: boolean): void {
    queue.value = queue.value.map(item => item.id === id ? { ...item, paused } : item);
  }

  function setErrorsSuppressed(suppressed: boolean): void {
    // 停机前尚未处理的保存失败仍然有效；普通错误不在恢复后重播。
    queue.value = suppressed
      ? queue.value.filter(item => item.type !== 'error' || item.persistent)
      : trimNotifications(queue.value, false);
    suppressErrors.value = suppressed;
  }

  return { visible, errorRevision, show, hide, setPaused, setErrorsSuppressed };
});

export type NotificationStore = ReturnType<typeof useNotificationStore>;
