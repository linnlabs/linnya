import type { ScheduledTask } from '@app/schemas/scheduled-tasks';
import { parseCustomAgentRuntimeId } from '@/domains/conversation/features/user-agents';

/** 正在使用该用户 Agent 的未结束定时任务数；已结束的一次性任务不再受删除影响。 */
export function countScheduledTasksUsingAgent(
  tasks: readonly Pick<ScheduledTask, 'agent' | 'state'>[],
  agentId: string,
): number {
  return tasks.filter(
    task => parseCustomAgentRuntimeId(task.agent) === agentId && task.state !== 'finished',
  ).length;
}
