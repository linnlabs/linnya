import type { ConversationActivity } from '@app/schemas';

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
  // Flow 会保留可恢复的 Provider/工具错误给交互式会话；由 Host 发起的运行应把这次尝试算作失败。
  const pauseReason = activity.pause?.reason;
  if (activity.pause?.settled && (pauseReason?.startsWith('llm.') || pauseReason?.startsWith('tool.'))) return 'failed';
  return activity.state === 'awaiting_approval' || activity.state === 'awaiting_answer' || activity.state === 'interrupted'
    ? activity.state : 'running';
}
