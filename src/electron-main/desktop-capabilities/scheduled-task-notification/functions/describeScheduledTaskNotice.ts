import { describeScheduledCommandResult, type ScheduledTaskNotification } from '@app/schemas/scheduled-tasks';

export interface ScheduledTaskNoticeText {
  readonly title: string;
  readonly body: string;
}

/** 系统通知的文案：标题是任务名，正文只写结果。应用名由系统显示。 */
export function describeScheduledTaskNotice(event: ScheduledTaskNotification, chinese: boolean): ScheduledTaskNoticeText {
  const text = (zh: string, en: string): string => (chinese ? zh : en);
  switch (event.kind) {
    case 'completed':
      return { title: event.task_name, body: text('已完成，点击查看结果', 'Finished. Click to see the result') };
    case 'awaiting_approval':
      return {
        title: event.task_name,
        body: event.interrupted
          ? text('应用重启后批准已失效，点击查看', 'The approval expired after a restart. Click to review')
          : text('正在等待你批准命令', 'Awaiting your approval'),
      };
    case 'failed': {
      if (!event.command_result) {
        return { title: event.task_name, body: text('运行未完成，点击查看原因', 'Run did not complete. Click to view details') };
      }
      const cause = describeScheduledCommandResult(event.command_result, text('zh', 'en'));
      return { title: event.task_name, body: text(`运行未完成：${cause}`, `Run did not complete: ${cause}`) };
    }
    case 'auto_paused':
      return {
        title: event.task_name,
        body: event.cause === 'failures'
          ? text('连续失败，已自动暂停', 'Paused after several failures in a row')
          : text('连续 14 天未查看结果，已自动暂停', 'Paused because results remained unread for 14 days'),
      };
    case 'awaiting_enable':
      return {
        title: event.task_name,
        body: text('外部 Agent 新建或修改了此任务，等你启用', 'Created or changed by an external agent. Turn it on to let it run'),
      };
    case 'catch_up':
      return {
        title: text('正在补执行定时任务', 'Catching up on scheduled tasks'),
        body: text(`${event.task_count} 个错过的任务`, `${event.task_count} missed tasks`),
      };
  }
}
