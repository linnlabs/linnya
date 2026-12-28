import { describeScheduledCommandResult, type ScheduledTaskNotification } from '@app/schemas/scheduled-tasks';
import type { ScheduledTaskRuntimeMessageResolver } from '../definitions/scheduledTaskMessages';
import { runReasonText } from './presentScheduledTask';

export interface ScheduledTaskNotificationPresentation {
  readonly text: string;
  readonly type: 'info' | 'success' | 'warning' | 'error';
}

/** 窗口在前台时 Main 转来的通知，变成应用内提示的一句话。 */
export function formatScheduledTaskNotification(
  notification: ScheduledTaskNotification,
  message: ScheduledTaskRuntimeMessageResolver,
  locale: string,
): ScheduledTaskNotificationPresentation {
  switch (notification.kind) {
    case 'completed':
      return { text: message('scheduledTasks.notify.completed', { name: notification.task_name }), type: 'success' };
    case 'awaiting_approval': {
      // 重启后原审批已失效：这次运行不会再继续，提示用户回原对话看；命令任务没有对话，改看任务。
      const interrupted = notification.conversation_id === null
        ? 'scheduledTasks.notify.commandApprovalInterrupted'
        : 'scheduledTasks.notify.approvalInterrupted';
      return {
        text: message(notification.interrupted ? interrupted : 'scheduledTasks.notify.awaitingApproval', {
          name: notification.task_name,
        }),
        type: 'warning',
      };
    }
    case 'failed':
      return {
        text: message('scheduledTasks.notify.failed', {
          name: notification.task_name,
          reason: notification.command_result
            ? describeScheduledCommandResult(notification.command_result, locale)
            : runReasonText(notification.reason, message),
        }),
        type: 'error',
      };
    case 'auto_paused':
      return {
        text: message(
          notification.cause === 'failures' ? 'scheduledTasks.notify.autoPausedFailures' : 'scheduledTasks.notify.autoPausedUnviewed',
          { name: notification.task_name },
        ),
        type: 'warning',
      };
    case 'awaiting_enable':
      return { text: message('scheduledTasks.notify.awaitingEnable', { name: notification.task_name }), type: 'warning' };
    case 'catch_up':
      return { text: message('scheduledTasks.notify.catchUp', { count: notification.task_count }), type: 'info' };
  }
}
