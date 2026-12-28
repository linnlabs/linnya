import type { InboxNotice } from '@app/schemas/inbox';
import { useLocalization } from '@app/localization';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { openProjectWorkspaceFromSidebar } from '@/app/layout/orchestration/openProjectWorkspaceFromSidebar';
import { useNavigationScope } from '@/app/navigation';
import { useNotificationStore } from '@/app/notification';
import {
  ensureInboxLocalizationRegistered,
  formatInboxNotice,
  INBOX_MESSAGE_FALLBACKS,
  refreshProjectInboxCount,
  startInboxLifecycle,
  useInboxModalStore,
  type InboxMessageResolver,
} from '@/domains/inbox';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';

/**
 * 导航到通知指向的项目，并打开该项目的收件箱弹层（定位到具体来件或项目汇总列表）。
 * 复用侧栏项目打开编排，确保文档先保存再切换项目，且被后续点击接管时不再误开弹层。
 */
export async function openInboxNoticeTarget(notice: InboxNotice): Promise<boolean> {
  const projectId = notice.project_id.trim();
  if (!projectId) return false;
  const opened = await openProjectWorkspaceFromSidebar(projectId);
  if (!opened) return false;
  useLayoutStore().setSidebarNav('project');
  useInboxModalStore().open({
    projectId,
    itemId: notice.item_id,
  });
  return true;
}

/**
 * 应用级收件箱生命周期：
 * - 监听后端 `onChanged(projectId)`，常规来件后台静默刷新对应项目未处理数；
 * - 监听项目切换，切入项目时静默刷新该项目未处理数，严格隔离各项目数据；
 * - 收到 `onNotify(event, false)` 时通过原全局通知展示不含正文的提示并提供「查看」入口；
 * - 收到 `onNotify(event, true)` 时导航到目标项目及对应来件或汇总。
 */
export function startInboxAppNotifications(): () => void {
  ensureInboxLocalizationRegistered();
  const { message } = useLocalization();
  const inboxMessage: InboxMessageResolver = (key, params) =>
    message(key, INBOX_MESSAGE_FALLBACKS[key], params);

  const navigationScope = useNavigationScope();
  const modalStore = useInboxModalStore();
  const notifications = useNotificationStore();
  const projectsStore = useWorkspaceProjectsStore();

  const stopLifecycle = startInboxLifecycle({
    getActiveProjectId: () => navigationScope.currentProjectId,
    getOpenModalProjectId: () => (modalStore.visible ? modalStore.projectId : null),
    onNotify: (notice, open) => {
      if (open) {
        void openInboxNoticeTarget(notice).catch(error => {
          console.warn('[Inbox] 无法导航到通知对应的收件箱项目', { notice, error });
        });
        return;
      }

      // 用户正看着该项目的收件箱弹层时，列表已随变更事件刷新，不再重复弹出前台提示。
      if (modalStore.visible && modalStore.projectId === notice.project_id) {
        return;
      }

      const projectName = projectsStore.projects.find(project => project.id === notice.project_id)?.name ?? null;
      const text = formatInboxNotice(notice, projectName, inboxMessage);
      notifications.show(text, 'info', {
        action: {
          label: inboxMessage('inbox.notify.view'),
          onClick: () => {
            void openInboxNoticeTarget(notice).catch(error => {
              console.warn('[Inbox] 无法从前台提示打开收件箱', { notice, error });
            });
          },
        },
      });
    },
  });

  const stopScopeWatch = navigationScope.onScopeDidChange(({ scope }) => {
    if (scope.kind === 'project') {
      void refreshProjectInboxCount(scope.projectId);
    }
  });

  return () => {
    stopLifecycle();
    stopScopeWatch();
  };
}
