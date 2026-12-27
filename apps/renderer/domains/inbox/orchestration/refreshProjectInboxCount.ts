import { inboxClient } from '../adapters/inboxClient';
import { useInboxStore } from '../store/inboxStore';

const inFlightByProject = new Map<string, Promise<void>>();
const pendingAgainByProject = new Set<string>();

/**
 * 静默刷新单个项目的收件箱未处理数与未读数。
 * 同一项目连续收到变化推送时合并请求，不并发请求、不弹前台提示、不影响其他项目状态。
 */
export function refreshProjectInboxCount(projectId: string): Promise<void> {
  const normalizedProjectId = projectId.trim();
  if (!normalizedProjectId || !inboxClient.isAvailable()) return Promise.resolve();

  const existing = inFlightByProject.get(normalizedProjectId);
  if (existing) {
    pendingAgainByProject.add(normalizedProjectId);
    return existing;
  }

  const store = useInboxStore();
  const promise = (async () => {
    try {
      do {
        pendingAgainByProject.delete(normalizedProjectId);
        const page = await inboxClient.list({
          project_id: normalizedProjectId,
          status: 'pending',
          limit: 1,
        });
        store.applyProjectCounts(normalizedProjectId, {
          pendingCount: page.pending_count,
          unreadCount: page.unread_count,
        });
      } while (pendingAgainByProject.has(normalizedProjectId));
    } catch (error: unknown) {
      console.warn('[inbox] 后台静默更新项目收件箱数量失败', { projectId: normalizedProjectId, error });
    } finally {
      inFlightByProject.delete(normalizedProjectId);
      pendingAgainByProject.delete(normalizedProjectId);
    }
  })();

  inFlightByProject.set(normalizedProjectId, promise);
  return promise;
}
