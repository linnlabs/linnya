import { createTimer } from '@linnya/renderer-ui';
import { watch } from 'vue';
import { useBackendHealthStore } from '../../backend-health/store/backendHealthStore';
import { NOTIFICATION_DURATION_MS, type NotificationEntry } from '../definitions/notification';
import { useNotificationStore } from '../store/notificationStore';

function createDismissal(item: NotificationEntry, dismiss: () => void) {
  const timer = createTimer();
  let remaining = NOTIFICATION_DURATION_MS[item.type];
  let started = 0;

  function setPaused(paused: boolean) {
    if (paused && timer.pending) {
      remaining -= performance.now() - started;
      timer.cancel();
    } else if (!paused && !timer.pending) {
      started = performance.now();
      timer.start(dismiss, remaining);
    }
  }
  return { revision: item.revision, setPaused, cancel: timer.cancel };
}

export function startNotificationAutoDismissal(store = useNotificationStore()): () => void {
  const health = useBackendHealthStore();
  const stopHealth = watch(() => health.isUnavailable, store.setErrorsSuppressed, { immediate: true, flush: 'sync' });
  const active = new Map<number, ReturnType<typeof createDismissal>>();
  const stopWatching = watch(() => store.visible, items => {
    // 只重置重新提交的那条，其他通知的剩余时间不随队列进出而变化。
    for (const [id, dismissal] of active) {
      if (!items.some(item => item.revision === dismissal.revision)) {
        dismissal.cancel();
        active.delete(id);
      }
    }
    for (const item of items) {
      if (item.persistent) continue;
      const dismissal = active.get(item.id) ?? createDismissal(item, () => store.hide(item.id));
      active.set(item.id, dismissal);
      dismissal.setPaused(item.paused);
    }
  }, { immediate: true, flush: 'sync' });

  return () => {
    stopHealth();
    stopWatching();
    for (const dismissal of active.values()) dismissal.cancel();
  };
}
