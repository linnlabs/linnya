import { readWorkbenchSummary } from '../adapters/workbenchClient';
import { measureTaskImpact, type TaskImpact } from '../functions/taskAvailability';

/** 停用前现读一次：总览可能从没打开过，缓存的数字也可能已经过时。没读到任务时抛错，不能当成没有任务表。 */
export async function readTaskImpact(): Promise<TaskImpact | null> {
  const summary = await readWorkbenchSummary();
  if (summary.unavailable.includes('tasks')) throw new Error('任务数据未读取');
  return measureTaskImpact(summary);
}
