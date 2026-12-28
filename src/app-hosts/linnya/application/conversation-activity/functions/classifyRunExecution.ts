import type { ConversationActivity } from '@app/schemas';
import { APPLICATION_EXIT_PAUSE_REASON, APPLICATION_RESTART_PAUSE_REASON, USER_PAUSE_REASON } from '../../run-resumption';

/** 由 Host 发起的一次运行现在怎么样。`missing` 是运行记录已经不在。 */
export type RunExecutionState =
  | 'running'
  | 'awaiting_approval'
  | 'awaiting_answer'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'missing';

/**
 * 定时任务和交给 Agent 的评论都要问“这次运行成了没有”，规则只在这里写一份。
 * 传入按运行编号读到的活动事实（`readConversationActivities` 的 `exactRuns`）。
 */
export function classifyRunExecution(activity: ConversationActivity | undefined): RunExecutionState {
  if (!activity?.run_id) return 'missing';
  if (activity.run_status === 'completed' || activity.run_status === 'failed') return activity.run_status;
  // Flow 保留可继续的错误。只有用户暂停和应用退出、恢复造成的中断不算本次执行失败。
  const pause = activity.pause;
  if (
    pause?.settled
    && pause.reason !== USER_PAUSE_REASON
    && pause.reason !== APPLICATION_EXIT_PAUSE_REASON
    && pause.reason !== APPLICATION_RESTART_PAUSE_REASON
  ) return 'failed';
  return activity.state === 'awaiting_approval' || activity.state === 'awaiting_answer' || activity.state === 'interrupted'
    ? activity.state : 'running';
}
