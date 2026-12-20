import type { WorkbenchSource } from '@app/schemas/workbench';
import type { OverviewDisplay } from '../definitions/overviewDisplay';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import type { OverviewProjectItem } from '../definitions/overviewProjection';
import { areNeedsUncertain, areRunsUncertain } from './workbenchProjects';

/** 两种布局共用显示规则，尤其不能把缺失来源写成没有任务、待办或运行。 */
export function projectDisplay(
  entry: OverviewProjectItem,
  fields: OverviewDisplay['projects']['fields'],
  unavailable: readonly WorkbenchSource[],
  stale: boolean,
  message: WorkbenchMessageResolver,
) {
  const { project, progress, runningTitle } = entry;
  const ready = progress?.state === 'ready' && progress.total > 0 ? progress : null;
  const overdue = ready !== null && ready.overdueCount > 0;
  const headline = project.status?.headline ?? message(
    stale || unavailable.includes('progress') ? 'workbench.project.statusUnread' : 'workbench.status.none',
  );
  let due = '';
  if (fields.due && ready) {
    if (overdue) due = message('workbench.project.overdue', { count: ready.overdueCount });
    else if (ready.dueSoonCount) due = message('workbench.project.dueSoon', { count: ready.dueSoonCount });
  }
  const count = fields.count && ready ? `${ready.done} / ${ready.total}` : '';
  const pending = areNeedsUncertain(unavailable, stale)
    ? message('workbench.project.unread')
    : project.needs.length ? message('workbench.project.pending', { count: project.needs.length }) : '';
  const running = runningTitle ?? (areRunsUncertain(unavailable, stale) ? message('workbench.running.unread') : '');
  return {
    ready, headline, count, due, overdue, pending, running,
    tasksUnread: progress?.state === 'unavailable' && (fields.count || fields.due),
  };
}
