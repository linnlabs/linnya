import type { PendingDecision } from '@app/schemas/conversation-decisions';
import type {
  WorkbenchNeed, WorkbenchProgress, WorkbenchProject, WorkbenchSource, WorkbenchSummary, WorkbenchTasks,
} from '@app/schemas/workbench';
import type { RecentProjectOutput } from 'src/domains/action-ledger';
import type { InactiveTaskPlugin, WorkbenchPorts } from '../definitions/workbenchPorts';
import { compareProjects } from '../functions/compareProjects';
import { compareNeeds, projectDecisionNeed, projectTaskNeeds } from '../functions/projectNeeds';
import { projectScheduleNotices } from '../functions/projectNotices';
import { projectWorkPeriod } from '../functions/projectWorkPeriod';
import { projectTasks } from '../functions/projectWorkItemTotals';
import { readProgressDocuments } from './readProgressDocuments';
import { readWorkItems } from './projectWorkItems';
import { readRunActivities } from './readRunActivities';

const OUTPUTS_PER_PROJECT = 3;

/**
 * 把各来源合成一份跨项目汇总。
 *
 * 来源互相隔离：一个读不到只记进 `unavailable`，其他照常给。项目列表本身读不到时没有可展示的东西，直接失败。
 * 没有所属项目的对话不在任何项目卡片里，不计入。
 */
async function readNeedSources(ports: WorkbenchPorts, onlyProject?: string) {
  const now = ports.now();
  const period = projectWorkPeriod(now);
  const projects = ports.listProjects().filter(project => onlyProject === undefined || project.id === onlyProject);
  const projectIds = projects.map(project => project.id);
  const unavailable = new Set<WorkbenchSource>();
  const fail = (source: WorkbenchSource, error: unknown): void => {
    unavailable.add(source);
    ports.reportFailure(source, error);
  };
  async function attempt<T>(source: WorkbenchSource, read: () => T | Promise<T>, empty: T): Promise<T> {
    try {
      return await read();
    } catch (error: unknown) {
      fail(source, error);
      return empty;
    }
  }

  const activities = await attempt('runs', () => readRunActivities(ports, fail, onlyProject), null);
  // 提问和审批都挂在运行上：运行读不到时不能说它们没有。
  if (activities === null) for (const source of ['questions', 'approvals'] as const) unavailable.add(source);
  const decisions = await attempt<readonly PendingDecision[]>('decisions', () => ports.decisions.listAwaitingUser(), []);
  const workItems = await attempt(
    'tasks', () => readWorkItems(ports.workItems(), projectIds, period, error => fail('tasks', error)), [],
  );
  const inactivePlugins = await attempt('tasks', () => ports.inactiveTaskPlugins(), new Map<string, InactiveTaskPlugin>());
  const itemsByProject = new Map(workItems.map(item => [item.projectId, item]));
  const readProjectTasks = (projectId: string): WorkbenchTasks => {
    const tasks = projectTasks(itemsByProject.get(projectId));
    if (tasks.state === 'ready') return tasks;
    if (unavailable.has('tasks')) return { state: 'unavailable' };
    const plugin = inactivePlugins.get(projectId);
    return plugin ? { state: 'plugin_off', plugin_name: plugin.name, installed: plugin.installed } : tasks;
  };

  const entries = projects.map(project => {
    const own = (activities ?? []).filter(entry => entry.projectId === project.id).map(entry => entry.item);
    const tasks = itemsByProject.get(project.id);
    const needs: WorkbenchNeed[] = [
      ...own.flatMap(item => item.kind === 'need' ? [item.need] : []),
      ...decisions.filter(card => card.project_id === project.id).map(projectDecisionNeed),
      ...(tasks ? projectTaskNeeds(tasks) : []),
    ];
    return { project, own, needs: needs.sort(compareNeeds) };
  });
  return { entries, projectIds, now, period, unavailable, readProjectTasks, fail, attempt };
}

/** 只为清单读取待办来源。进展正文、产出和定时任务与这次确认无关。 */
export async function readWorkbenchNeeds(ports: WorkbenchPorts, onlyProject?: string) {
  const { entries, unavailable, readProjectTasks } = await readNeedSources(ports, onlyProject);
  return {
    projects: entries.map(({ project, needs }) => ({ project_id: project.id, name: project.name, needs, tasks: readProjectTasks(project.id) })),
    unavailable,
  };
}

export async function readWorkbenchSummary(ports: WorkbenchPorts): Promise<WorkbenchSummary> {
  const { entries, projectIds, now, period, unavailable, readProjectTasks, fail, attempt } = await readNeedSources(ports);
  // 来件不加入项目 needs，保持项目排序、批量确认和删除前提示各自的范围。
  const incoming = await attempt('inbox', ports.pendingInboxCount, 0);
  const schedules = await attempt('schedules', () => projectScheduleNotices(ports.listSchedules()), []);
  const statuses = await attempt('progress', () => ports.statuses.list(), null);
  const progress = await attempt('progress',
    () => readProgressDocuments(ports.progress, error => fail('progress', error)), new Map<string, WorkbenchProgress>());
  // 产出没有自己的来源名，和进展同在“项目进展”一栏，读不到时一并说明。
  const outputs = await attempt<readonly RecentProjectOutput[]>('progress', () => ports.readOutputs(projectIds, OUTPUTS_PER_PROJECT), []);

  const totals = await attempt('progress', () => ports.countOutputs(projectIds, period.completedSince), null);
  const summary = entries.map<WorkbenchProject>(({ project, own, needs }) => ({
    project_id: project.id,
    name: project.name,
    last_active_at: project.lastActiveAt,
    status: statuses?.get(project.id) ?? null,
    tasks: readProjectTasks(project.id),
    progress: progress.get(project.id) ?? null,
    recent_output_count: totals?.get(project.id) ?? 0,
    outputs: outputs.filter(output => output.projectId === project.id).map(output => ({
      document_node_id: output.documentId, title: output.title, document_type: output.documentType,
      action: output.action, at: output.at, conversation_id: output.conversationId,
    })),
    running: own.flatMap(item => item.kind === 'run' ? [item.run] : [])
      .sort((left, right) => right.started_at - left.started_at),
    needs,
    notices: [
      ...own.flatMap(item => item.kind === 'notice' ? [item.notice] : []),
      ...schedules.filter(entry => entry.projectId === project.id).map(entry => entry.notice),
    ].sort((left, right) => right.at - left.at),
  })).sort(compareProjects);

  return {
    generated_at: now,
    since: period.completedSince,
    projects: summary,
    attention_count: summary.reduce((total, project) => total + project.needs.length, incoming),
    unavailable: [...unavailable],
  };
}
