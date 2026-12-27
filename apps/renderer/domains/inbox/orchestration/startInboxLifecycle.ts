import type { InboxNotice } from '@app/schemas/inbox';
import { inboxClient } from '../adapters/inboxClient';
import { useInboxStore } from '../store/inboxStore';
import { refreshProjectInboxCount } from './refreshProjectInboxCount';

export interface StartInboxLifecycleOptions {
  /** 返回当前界面所在项目 ID，用于判断后台来件是否需要立刻静默刷新角标。 */
  readonly getActiveProjectId: () => string | null;
  /** 返回当前已打开收件箱弹层的项目 ID，用于协同更新。 */
  readonly getOpenModalProjectId: () => string | null;
  /** 通知展示与点击导航由 app 层编排，避免本域反向依赖导航或通知栏。 */
  readonly onNotify: (event: InboxNotice, open: boolean) => void;
}

/**
 * 订阅后端收件箱变更与通知事件，不建立任何轮询。
 * 常规来件触发 `onChanged(projectId)` 时后台静默更新对应项目的待处理数与变更序号。
 */
export function startInboxLifecycle(options: StartInboxLifecycleOptions): () => void {
  if (!inboxClient.isAvailable()) return () => undefined;
  const store = useInboxStore();

  const stopChanged = inboxClient.onChanged(rawProjectId => {
    const projectId = rawProjectId.trim();
    if (!projectId) return;
    store.noteProjectChanged(projectId);
    const shouldRefreshCount = projectId === options.getActiveProjectId()
      || projectId === options.getOpenModalProjectId()
      || store.hasProjectSnapshot(projectId);
    if (shouldRefreshCount) {
      void refreshProjectInboxCount(projectId);
    }
  });

  const stopNotify = inboxClient.onNotify(options.onNotify);

  const initialProjectId = options.getActiveProjectId();
  if (initialProjectId) {
    void refreshProjectInboxCount(initialProjectId);
  }

  return () => {
    stopChanged();
    stopNotify();
  };
}
