import type { InboxNotice } from '@app/schemas/inbox';
import { useLocalization } from '@app/localization';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useNotificationStore } from '@/app/notification';
import {
  ensureInboxLocalizationRegistered,
  formatInboxNotice,
  INBOX_MESSAGE_FALLBACKS,
  startInboxLifecycle,
  type InboxMessageResolver,
} from '@/domains/inbox';
import { useWorkbenchViewStore } from '@/domains/workbench';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';

/**
 * 导航到通知指向的统一总览「等你处理」：
 * - 单项（携带 item_id）：走正式导航屏障进入总览并直接定位原件，不绕过未保存文档保护；
 * - 多项（item_id 为 null）：进入对应项目的来件筛选。
 */
export async function openInboxNoticeTarget(notice: InboxNotice): Promise<boolean> {
  const projectId = notice.project_id.trim();
  if (!projectId) return false;
  const itemId = notice.item_id?.trim() || null;
  return getWorkspaceNavigationPort().openWorkbench({
    projectId,
    needKind: itemId ? null : 'incoming',
    inboxItemId: itemId,
  });
}

function isViewingNoticeInForeground(notice: InboxNotice): boolean {
  const layoutStore = useLayoutStore();
  if (layoutStore.state.scene.kind !== 'workbench') return false;
  const view = useWorkbenchViewStore();
  if (view.page !== 'needs' || view.handledScroll !== null) return false;
  if (
    view.activePanel?.kind === 'incoming'
    && view.activePanel.projectId === notice.project_id
    && (notice.item_id === null || view.activePanel.itemId === notice.item_id)
  ) {
    return true;
  }
  return (
    view.needsProjectId === notice.project_id
    && (view.needsType === 'all' || view.needsType === 'incoming')
    && view.incomingStatus !== 'handled'
  );
}

/**
 * 应用级来件通知编排：
 * - 订阅 `onChanged` 刷新项目变更序号（总览待处理数由 `startWorkbenchAppLifecycle` 统一刷新，不另发计数请求）；
 * - 收到 `onNotify(event, false)` 时在前台通过原全局通知展示不含正文的提示并提供「查看」入口；
 * - 收到 `onNotify(event, true)` 时通过正式导航端口直达总览对应原件或项目来件筛选。
 */
export function startInboxAppNotifications(): () => void {
  ensureInboxLocalizationRegistered();
  const { message } = useLocalization();
  const inboxMessage: InboxMessageResolver = (key, params) =>
    message(key, INBOX_MESSAGE_FALLBACKS[key], params);

  const notifications = useNotificationStore();
  const projectsStore = useWorkspaceProjectsStore();

  return startInboxLifecycle({
    onNotify: (notice, open) => {
      if (open) {
        void openInboxNoticeTarget(notice).catch(error => {
          console.warn('[Inbox] 无法导航到通知对应的来件目标', { notice, error });
        });
        return;
      }

      // 前台已经停留在对应来件或项目来件列表时，列表会随变更事件刷新，避免重复弹出通知。
      if (isViewingNoticeInForeground(notice)) {
        return;
      }

      const projectName = projectsStore.projects.find(project => project.id === notice.project_id)?.name ?? null;
      const text = formatInboxNotice(notice, projectName, inboxMessage);
      notifications.show(text, 'info', {
        action: {
          label: inboxMessage('inbox.notify.view'),
          onClick: () => {
            void openInboxNoticeTarget(notice).catch(error => {
              console.warn('[Inbox] 无法从前台提示打开来件', { notice, error });
            });
          },
        },
      });
    },
  });
}
