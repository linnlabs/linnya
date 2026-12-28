import type { InboxNotice } from '@app/schemas/inbox';
import { inboxClient } from '../adapters/inboxClient';
import { useInboxStore } from '../store/inboxStore';

export interface StartInboxLifecycleOptions {
  /** 通知展示与点击导航由 app 层编排，避免本域反向依赖导航或通知栏。 */
  readonly onNotify: (event: InboxNotice, open: boolean) => void;
}

/**
 * 订阅后端来件变更与通知事件，不建立轮询，也不发起独立的项目计数读取。
 * 待处理总数统一由总览 summary 的 `needs_user_count` 提供，此处仅递增项目变更序号供已挂载视图重读。
 */
export function startInboxLifecycle(options: StartInboxLifecycleOptions): () => void {
  if (!inboxClient.isAvailable()) return () => undefined;
  const store = useInboxStore();

  const stopChanged = inboxClient.onChanged(rawProjectId => {
    const projectId = rawProjectId.trim();
    if (!projectId) return;
    store.noteProjectChanged(projectId);
  });

  const stopNotify = inboxClient.onNotify(options.onNotify);

  return () => {
    stopChanged();
    stopNotify();
  };
}
