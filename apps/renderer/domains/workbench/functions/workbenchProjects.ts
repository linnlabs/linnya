import type { WorkbenchNeed, WorkbenchNotice, WorkbenchProject, WorkbenchRun, WorkbenchSource, WorkbenchSummary } from '@app/schemas/workbench';

/** 刚做完的项目还要看多久。用户做完别的事回来，正是想看这期间的进展。 */
const RECENT_ACTIVITY_MS = 24 * 60 * 60 * 1_000;

/**
 * 没有动静：没人在做、没有事等用户、没有异常，最近一天也没有新的进展或产出可看。这样的项目收成一行，
 * 进展和任务数仍可展开看，不因为安静就看不到。`now` 用这次汇总的生成时间，与卡片上的内容是同一刻。
 */
export function isQuietProject(project: WorkbenchProject, now: number): boolean {
  if (project.running.length > 0 || project.needs.length > 0 || project.notices.length > 0) return false;
  const hasResults = project.progress !== null || project.outputs.length > 0;
  return !hasResults || now - project.last_active_at >= RECENT_ACTIVITY_MS;
}

const NEED_SOURCES: Record<WorkbenchNeed['kind'], WorkbenchSource> = {
  question: 'questions', approval: 'approvals', decision: 'decisions', task: 'tasks',
};

/** 只有本项所属来源读全了，清单里不再出现才意味着已经处理。 */
export function isNeedSourceMissing(need: WorkbenchNeed, unavailable: readonly WorkbenchSource[]): boolean {
  return unavailable.includes(NEED_SOURCES[need.kind]);
}

/** 有待办来源没读到时，列出来的只是已知的部分；一条都没有也不能说“没有”。 */
export function areNeedsUncertain(unavailable: readonly WorkbenchSource[], stale = false): boolean {
  return stale || Object.values(NEED_SOURCES).some(source => unavailable.includes(source));
}

/** 运行来源没读到或整次结果不是最新时，没有运行也不能说“没有”。 */
export function areRunsUncertain(unavailable: readonly WorkbenchSource[], stale = false): boolean {
  return stale || unavailable.includes('runs');
}

/** 项目进展没读到不影响判断有没有动静，其余来源都影响。 */
export function isQuietUncertain(unavailable: readonly WorkbenchSource[]): boolean {
  return unavailable.some(source => source !== 'progress');
}

export interface WorkbenchRunGroup {
  readonly run: WorkbenchRun;
  readonly children: readonly WorkbenchRun[];
}

/**
 * 同步子任务跟在发起它的运行下面。父运行不在这次结果里时子任务单独成行，不能因为找不到父级而不显示。
 */
export function groupRunsByParent(runs: readonly WorkbenchRun[]): WorkbenchRunGroup[] {
  const ids = new Set(runs.map(run => run.run_id));
  const isRoot = (run: WorkbenchRun): boolean => run.parent_run_id === null || !ids.has(run.parent_run_id);
  return runs.filter(isRoot).map(run => ({ run, children: collectDescendants(run.run_id, runs) }));
}

/** 子任务还能再派子任务；列表只缩进一级，层级关系看对话里的详情。 */
function collectDescendants(runId: string, runs: readonly WorkbenchRun[]): WorkbenchRun[] {
  return runs
    .filter(run => run.parent_run_id === runId)
    .flatMap(run => [run, ...collectDescendants(run.run_id, runs)]);
}

/** 去掉已经看过的异常提示。待办不在此列：只有真的处理了才会消失。 */
export function hideSeenNotices(summary: WorkbenchSummary, isSeen: (notice: WorkbenchNotice) => boolean): WorkbenchSummary {
  return {
    ...summary,
    projects: summary.projects.map(project => ({ ...project, notices: project.notices.filter(notice => !isSeen(notice)) })),
  };
}
