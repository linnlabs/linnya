import type { ConversationActivity } from '@app/schemas';
import type { WorkbenchNotice } from '@app/schemas/workbench';
import type { ScheduledTaskRecord } from '../../scheduled-tasks';

/** App 退出时还在跑、重启后收口成失败的运行：对用户来说是中断，不是做错了。 */
const ABANDONED = 'RUN_ABANDONED';
/** 用户自己按的暂停。 */
const USER_PAUSE = 'user_pause';

/**
 * 没做完就停下的运行。用户主动取消或暂停的不算异常，不提示。
 * `reason` 给稳定代码，说法归界面。
 */
export function projectRunNotice(input: {
  readonly activity: ConversationActivity;
  readonly conversationId: string;
  readonly title: string | null;
  readonly errorCode: string | null;
}): WorkbenchNotice | null {
  const { activity } = input;
  if (activity.run_id === null || activity.updated_at === null) return null;
  const base = {
    id: activity.run_id, at: activity.updated_at, title: input.title,
    conversation_id: input.conversationId, scheduled_task_id: null,
  };
  if (activity.run_status === 'failed') {
    return { ...base, kind: input.errorCode === ABANDONED ? 'run_interrupted' : 'run_failed', reason: input.errorCode };
  }
  if (activity.run_status === 'paused' && activity.pause?.settled && activity.pause.reason !== USER_PAUSE) {
    return { ...base, kind: 'run_interrupted', reason: activity.pause.reason ?? null };
  }
  return null;
}

/** 系统替用户暂停的定时任务：连续失败，或长期没人看结果。用户自己停的和一次性跑完的不算。 */
export function projectScheduleNotices(tasks: readonly ScheduledTaskRecord[]): Array<{ projectId: string; notice: WorkbenchNotice }> {
  return tasks.flatMap(task => {
    if (task.enabled || (task.paused_reason !== 'failures' && task.paused_reason !== 'unviewed')) return [];
    return [{ projectId: task.project_id, notice: {
      kind: 'schedule_paused' as const, id: task.id, at: task.updated_at, title: task.name,
      reason: task.paused_reason, conversation_id: null, scheduled_task_id: task.id,
    } }];
  });
}
