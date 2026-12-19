import type { WorkbenchNotice, WorkbenchProject, WorkbenchRun, WorkbenchSummary } from '@app/schemas/workbench';

/**
 * 没有动静：没人在做、没有事等用户、也没有异常。这样的项目收成一行，
 * 进展和任务数仍可展开看，不因为安静就看不到。
 */
export function isQuietProject(project: WorkbenchProject): boolean {
  return project.running.length === 0 && project.needs.length === 0 && project.notices.length === 0;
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
