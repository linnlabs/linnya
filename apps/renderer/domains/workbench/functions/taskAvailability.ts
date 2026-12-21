import type { WorkbenchProject, WorkbenchSummary, WorkbenchTasks } from '@app/schemas/workbench';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';

export type InactiveTasks = Extract<WorkbenchTasks, { state: 'plugin_off' }>;

/** 缺哪个插件、该启用还是安装。 */
export function requiredPluginText(tasks: InactiveTasks, message: WorkbenchMessageResolver): string {
  return message(tasks.installed ? 'workbench.pluginRequired.enable' : 'workbench.pluginRequired.install', { plugin: tasks.plugin_name });
}

/** 任务数给不出来的原因。缺插件要用户处理，没读到会自己恢复，两者不能混用一句话。 */
export function missingTasksText(tasks: Exclude<WorkbenchTasks, { state: 'ready' }>, message: WorkbenchMessageResolver): string {
  switch (tasks.state) {
    case 'no_table': return message('workbench.tasks.none');
    case 'plugin_off': return requiredPluginText(tasks, message);
    case 'unavailable': return message('workbench.tasks.unavailable');
  }
}

/** 有任务文件却用不了的任务插件。没有任务文件的项目不算，免得没用过任务的人一直看到提示。 */
export function findInactiveTasks(projects: readonly Pick<WorkbenchProject, 'tasks'>[]): InactiveTasks | null {
  for (const { tasks } of projects) if (tasks.state === 'plugin_off') return tasks;
  return null;
}

export interface TaskImpact {
  readonly tables: number;
  readonly waiting: number;
}

/** 停用任务插件会让多少内容不再显示；没有任务表时为 null。 */
export function measureTaskImpact(summary: WorkbenchSummary): TaskImpact | null {
  const tables = summary.projects.reduce((total, { tasks }) => total + (tasks.state === 'ready' ? tasks.table_count : 0), 0);
  const waiting = summary.projects.reduce((total, { needs }) => total + needs.filter(need => need.kind === 'task').length, 0);
  return tables ? { tables, waiting } : null;
}
