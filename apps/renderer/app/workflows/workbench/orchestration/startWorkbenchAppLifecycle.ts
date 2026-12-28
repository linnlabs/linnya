import { inboxClient } from '@/domains/inbox';
import { scheduledTasksClient } from '@/domains/scheduled-tasks';
import { refreshWorkbench, refreshWorkbenchIfViewed, startWorkbenchLifecycle } from '@/domains/workbench';
import { registerConversationNeedsPort } from '@/shared/ports/conversationNeedsPort';
import { subscribeToWorkspaceMutation } from '@/shared/ipc/workspaceMutationSubscription';
import { createConversationNeedsPort } from './createConversationNeedsPort';

/**
 * 工作台同时汇总项目、文档、来件、定时任务和插件的数据，它们各自已有发给界面的变化信号，
 * 这里接上即可，App Server 不必再转发一遍。
 */
export function startWorkbenchAppLifecycle(): () => void {
  registerConversationNeedsPort(createConversationNeedsPort());
  const stops = [
    startWorkbenchLifecycle(),
    subscribeToWorkspaceMutation(event => {
      // 文档内容写入很频繁，而且只影响页面上的摘录和产出；项目和文件的增删移动会改变待办数。
      if (event.type === 'workspace.document.updated') refreshWorkbenchIfViewed();
      else void refreshWorkbench();
    }),
    // 定时任务只带来“已暂停”的提示，不计入侧栏数字。
    scheduledTasksClient.onChanged(refreshWorkbenchIfViewed),
    // 停用任务插件后，它的任务不再计入“需要你”。
    window.electronAPI.plugins.onChanged(() => void refreshWorkbench()),
  ];
  if (inboxClient.isAvailable()) {
    // 来件变更直接驱动共用的总览汇总刷新（needs_user_count 由后端统一合并计算），不再发起独立计数请求。
    stops.push(inboxClient.onChanged(() => void refreshWorkbench()));
  }
  return () => stops.forEach(stop => stop());
}
