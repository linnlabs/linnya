import type {
  WorkbenchNeed,
  WorkbenchProject,
  WorkbenchProjectHealth,
  WorkbenchSummary,
} from '@app/schemas/workbench';
import type { LinnyaLocale } from '@app/localization';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import type { OverviewDisplay } from '../definitions/overviewDisplay';
import {
  NEED_TYPES,
  OVERVIEW_NEED_GROUPS,
  type OverviewIncomingEntry,
  type OverviewIncomingRowItem,
  type OverviewNeedGroup,
  type OverviewNeedItem,
  type OverviewNeedTypeFilter,
  type OverviewProjectItem,
  type OverviewProjectProgress,
  type OverviewQueueGroup,
  type OverviewQueueItem,
} from '../definitions/overviewProjection';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import type { WorkbenchPresentation, WorkbenchTarget } from '../definitions/workbenchPresentation';
import { isQuietProject } from './workbenchProjects';

const EXTENSION_PATTERN = /\.(md|markdown|slides|base|canvas|txt|pdf|docx|png|jpe?g|webp|svg)$/i;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const STALE_STATUS_THRESHOLD_MS = 3 * DAY_MS;

const HEALTH_SEVERITY: Readonly<Record<WorkbenchProjectHealth, number>> = {
  off_track: 0,
  at_risk: 1,
  on_track: 2,
};

function buildNeedKey(projectId: string, need: Pick<WorkbenchNeed, 'kind' | 'id'>): string {
  return `${projectId}:${need.kind}:${need.id}`;
}

/** 跨项目来件的稳定行键，按项目与原件编号隔离，不与原生待办冲突。 */
export function buildIncomingRowKey(projectId: string, itemId: string): string {
  return `${projectId}:incoming:${itemId}`;
}

export function stripDocumentExtension(title: string): string {
  const cleaned = title.replace(EXTENSION_PATTERN, '').trim();
  return cleaned.length > 0 ? cleaned : title;
}

export function computeStaleStatusDays(updatedAt: number, now: number): number | null {
  const elapsed = now - updatedAt;
  if (elapsed <= STALE_STATUS_THRESHOLD_MS) return null;
  return Math.floor(elapsed / DAY_MS);
}

/** 行和面板用同一份时长，避免跨单位时显示不同的等待时间。 */
function formatWaitingDuration(
  since: number,
  now: number,
  message: WorkbenchMessageResolver,
): Pick<OverviewNeedItem, 'waitingText' | 'shortWaitingText'> {
  const elapsed = Math.max(0, now - since);
  if (elapsed < MINUTE_MS) {
    return { waitingText: message('workbench.wait.longUnderMinute'), shortWaitingText: message('workbench.wait.justNow') };
  }
  if (elapsed < HOUR_MS) {
    const count = Math.floor(elapsed / MINUTE_MS);
    return { waitingText: message('workbench.wait.longMinutes', { count }), shortWaitingText: message('workbench.wait.minutes', { count }) };
  }
  const hours = Math.round(elapsed / HOUR_MS);
  if (hours < 24) {
    return { waitingText: message('workbench.wait.longHours', { count: hours }), shortWaitingText: message('workbench.wait.hours', { count: hours }) };
  }
  const count = Math.round(elapsed / DAY_MS);
  return { waitingText: message('workbench.wait.longDays', { count }), shortWaitingText: message('workbench.wait.days', { count }) };
}

function resolveNeedGroup(need: WorkbenchNeed): OverviewNeedItem['group'] {
  if (need.kind === 'question' || need.kind === 'approval') return 'blocking';
  if (need.kind === 'decision') return 'decision';
  return need.cause === 'review' ? 'review' : 'todo';
}

function buildNeedOpenTarget(projectId: string, need: WorkbenchNeed): WorkbenchTarget {
  switch (need.kind) {
    case 'question':
    case 'approval':
      return { kind: 'conversation', projectId, conversationId: need.conversation_id };
    case 'decision':
      return {
        kind: 'conversation',
        projectId,
        conversationId: need.card.conversation_id,
        decisionCardId: need.id,
      };
    case 'task':
      return {
        kind: 'record',
        projectId,
        documentId: need.document_node_id,
        recordId: need.record_id,
        title: need.title ?? '',
      };
  }
}

export function projectNeedItem(
  projectId: string,
  projectName: string,
  need: WorkbenchNeed,
  now: number,
  presentation: WorkbenchPresentation,
  message: WorkbenchMessageResolver,
): OverviewNeedItem {
  const group = resolveNeedGroup(need);
  let title: string;
  let supplement: string | null = null;
  let proposer: string | null = null;

  switch (need.kind) {
    case 'question':
      title = need.title;
      if (need.question_count !== null) {
        supplement = message('workbench.needs.questionCount', { count: need.question_count });
      }
      break;
    case 'approval': {
      const approvalReason = need.reason === null ? null : presentation.describeApprovalReason(need.reason);
      title = need.description ?? approvalReason ?? message('workbench.needs.approvalUntitled');
      // 没有用途说明时原因已经是标题，避免把同一句话再写一遍。
      if (need.description) supplement = approvalReason;
      break;
    }
    case 'decision':
      title = need.card.title;
      if (need.card.recommended_label) {
        supplement = message('workbench.needs.recommended', { option: need.card.recommended_label });
      }
      // 外部 Agent 可以不报名字，那时只说明它来自外部，不套用 Linnya 里的 Agent 名。
      proposer = need.card.external_sender
        ? need.card.external_sender.name ?? message('workbench.externalAgent')
        : presentation.agentName(need.card.agent_id);
      break;
    case 'task':
      title = need.title ?? message('workbench.needs.untitledTask');
      supplement = need.note;
      break;
  }

  return {
    key: buildNeedKey(projectId, need),
    projectId,
    projectName,
    need,
    title,
    supplement,
    proposer,
    group,
    groupLabel: message(`workbench.needs.group.${group}`),
    ...formatWaitingDuration(need.since, now, message),
    openTarget: buildNeedOpenTarget(projectId, need),
    openActionLabel: need.kind === 'task'
      ? message('workbench.needs.openTask')
      : message('workbench.needs.openConversation'),
  };
}

/** 将应用层传入的外部来件摘要投影为「等你处理」的统一行模型；无标题时回退为业务类型与来源。 */
export function projectIncomingRowItem(
  entry: OverviewIncomingEntry,
  projectName: string,
  message: WorkbenchMessageResolver,
): OverviewIncomingRowItem {
  const groupLabel = message('workbench.needs.group.incoming');
  const trimmedTitle = entry.title.trim();
  const title = trimmedTitle.length > 0 ? trimmedTitle : `${groupLabel} · ${entry.source}`;
  const origin = [entry.sender?.trim(), entry.source.trim()].filter(Boolean).join(' · ');
  const summary = entry.summary?.trim() ?? '';
  return {
    source: 'incoming',
    key: entry.key,
    projectId: entry.projectId,
    projectName,
    itemId: entry.itemId,
    title,
    group: 'incoming',
    groupLabel,
    supplement: summary || origin || null,
    receivedAt: entry.receivedAt,
    unread: entry.unread,
    handled: entry.handled,
    outgoing: entry.direction === 'outgoing',
    entry,
  };
}

export function collectSortedNeeds(
  summary: WorkbenchSummary,
  presentation: WorkbenchPresentation,
  message: WorkbenchMessageResolver,
  sort: OverviewDisplay['needs']['sort'],
): readonly OverviewNeedItem[] {
  const items: OverviewNeedItem[] = [];
  for (const project of summary.projects) {
    for (const need of project.needs) {
      items.push(
        projectNeedItem(project.project_id, project.name, need, summary.generated_at, presentation, message),
      );
    }
  }
  items.sort((a, b) => {
    if (sort === 'priority' && a.group !== b.group) return NEED_TYPES.indexOf(a.group) - NEED_TYPES.indexOf(b.group);
    return sort === 'newest' ? b.need.since - a.need.since : a.need.since - b.need.since;
  });
  return items;
}

function queueItemTimestamp(item: OverviewQueueItem): number {
  return item.source === 'need' ? item.needItem.need.since : item.receivedAt;
}

/**
 * 合并原生待办与外部来件并应用项目/类型筛选与排序：
 * - 默认优先列阻塞运行的审批与提问，其次决策、待办和验收，最后是来件；
 * - 原生待办同级先等得久的，来件默认最新收到的在前；外部来件不能插队到审批前。
 */
export function collectSortedQueueItems(params: {
  readonly summary: WorkbenchSummary;
  readonly incomingEntries: readonly OverviewIncomingEntry[];
  readonly presentation: WorkbenchPresentation;
  readonly message: WorkbenchMessageResolver;
  readonly sort: OverviewDisplay['needs']['sort'];
  readonly projectId: string | null;
  readonly type: OverviewNeedTypeFilter;
}): readonly OverviewQueueItem[] {
  const projectNames = new Map<string, string>();
  const items: OverviewQueueItem[] = [];

  for (const project of params.summary.projects) {
    projectNames.set(project.project_id, project.name);
    if (params.projectId !== null && project.project_id !== params.projectId) continue;
    if (params.type === 'incoming') continue;
    for (const need of project.needs) {
      const projected = projectNeedItem(
        project.project_id,
        project.name,
        need,
        params.summary.generated_at,
        params.presentation,
        params.message,
      );
      if (params.type !== 'all' && projected.group !== params.type) continue;
      items.push({
        source: 'need',
        key: projected.key,
        projectId: projected.projectId,
        projectName: projected.projectName,
        group: projected.group,
        groupLabel: projected.groupLabel,
        needItem: projected,
      });
    }
  }

  if (params.type === 'all' || params.type === 'incoming') {
    for (const entry of params.incomingEntries) {
      if (params.projectId !== null && entry.projectId !== params.projectId) continue;
      // 不可见或已删除项目的来件不进入列表，避免把已删除项目残留条混入当前视图。
      const projectName = projectNames.get(entry.projectId);
      if (projectName === undefined) continue;
      items.push(projectIncomingRowItem(entry, projectName, params.message));
    }
  }

  items.sort((a, b) => {
    if (params.sort === 'priority') {
      if (a.group !== b.group) {
        return OVERVIEW_NEED_GROUPS.indexOf(a.group) - OVERVIEW_NEED_GROUPS.indexOf(b.group);
      }
      if (a.group === 'incoming' && b.group === 'incoming') {
        return queueItemTimestamp(b) - queueItemTimestamp(a);
      }
      return queueItemTimestamp(a) - queueItemTimestamp(b);
    }
    return params.sort === 'newest'
      ? queueItemTimestamp(b) - queueItemTimestamp(a)
      : queueItemTimestamp(a) - queueItemTimestamp(b);
  });

  return items;
}

/** 先排序，组按第一件出现的顺序排列。同名项目仍按身份分开。 */
export function groupOverviewNeeds(
  items: readonly OverviewNeedItem[],
  group: OverviewDisplay['needs']['group'],
): readonly OverviewNeedGroup[] {
  if (group === 'none') return [{ key: 'all', title: null, items }];
  const groups = new Map<string, { key: string; title: string; items: OverviewNeedItem[] }>();
  for (const item of items) {
    const key = group === 'project' ? item.projectId : item.group;
    const existing = groups.get(key);
    if (existing) existing.items.push(item);
    else groups.set(key, { key, title: group === 'project' ? item.projectName : item.groupLabel, items: [item] });
  }
  return [...groups.values()];
}

/** 统一队列分组：每组只出现一次、组序由第一件决定；按类型分组或单项目筛选时把「再看本组」挂在对应组尾。 */
export function groupOverviewQueueItems(
  items: readonly OverviewQueueItem[],
  group: OverviewDisplay['needs']['group'],
  options: { readonly hasMoreIncoming: boolean; readonly projectFilter: string | null },
): readonly OverviewQueueGroup[] {
  if (group === 'none') {
    return [{ key: 'all', title: null, items, hasMoreInGroup: false }];
  }
  const groups = new Map<string, { key: string; title: string; items: OverviewQueueItem[] }>();
  for (const item of items) {
    const key = group === 'project' ? item.projectId : item.group;
    const existing = groups.get(key);
    if (existing) existing.items.push(item);
    else groups.set(key, { key, title: group === 'project' ? item.projectName : item.groupLabel, items: [item] });
  }
  return [...groups.values()].map(entry => ({
    ...entry,
    hasMoreInGroup: options.hasMoreIncoming && (
      (group === 'kind' && entry.key === 'incoming')
      || (group === 'project' && options.projectFilter !== null && entry.key === options.projectFilter)
    ),
  }));
}

/** 汇总先到时下一件已补到原位。原位已超出列表时，退到剩余的最后一件。 */
export function nextAfterCompletion<T>(
  items: readonly T[], index: number, lastVisibleIndex: number,
): T | undefined {
  if (index < 0) return items[Math.min(lastVisibleIndex, items.length - 1)];
  return items[index + 1] ?? items[index - 1];
}

export const ALL_PROJECTS_FILTER_VALUE = '__all_projects__';

/** 生成项目筛选下拉选项：按当前语言排序，重名项目附带项目标识便于区分和搜索。 */
export function buildProjectFilterOptions(
  projects: readonly Pick<WorkbenchProject, 'project_id' | 'name'>[],
  locale: LinnyaLocale,
  allLabel: string,
): readonly CustomSelectOption<string>[] {
  const nameCounts = new Map<string, number>();
  for (const project of projects) {
    nameCounts.set(project.name, (nameCounts.get(project.name) ?? 0) + 1);
  }
  const sorted = [...projects].sort((a, b) => a.name.localeCompare(b.name, locale, { numeric: true }));
  return [
    { value: ALL_PROJECTS_FILTER_VALUE, text: allLabel },
    ...sorted.map(project => ({
      value: project.project_id,
      text: project.name,
      ...((nameCounts.get(project.name) ?? 0) > 1
        ? { description: project.project_id, keywords: [project.project_id] }
        : {}),
    })),
  ];
}

/** 进度总数沿用 counts 各项相加（已不含已取消）。 */
export function buildProjectProgress(project: WorkbenchProject): OverviewProjectProgress | null {
  if (project.tasks.state === 'no_table') return null;
  if (project.tasks.state !== 'ready') return { state: 'unavailable' };
  const { counts, overdue_count: overdueCount, due_soon_count: dueSoonCount } = project.tasks;
  const total = counts.triage + counts.todo + counts.doing + counts.review + counts.done + counts.uncategorized;
  const done = counts.done;
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  return {
    state: 'ready',
    done,
    total,
    ratio,
    overdueCount,
    dueSoonCount,
  };
}

/** 汇总只给数量，没有单项截止时刻。先比较已逾期数量，再比较三天内到期数量。 */
function compareDue(a: WorkbenchProject, b: WorkbenchProject): number {
  const left = a.tasks.state === 'ready' ? a.tasks : null;
  const right = b.tasks.state === 'ready' ? b.tasks : null;
  return (right?.overdue_count ?? 0) - (left?.overdue_count ?? 0)
    || (right?.due_soon_count ?? 0) - (left?.due_soon_count ?? 0);
}

function compareProjects(
  a: WorkbenchProject,
  b: WorkbenchProject,
  sort: OverviewDisplay['projects']['sort'],
  locale: LinnyaLocale,
): number {
  switch (sort) {
    case 'risk': return (a.status ? HEALTH_SEVERITY[a.status.health] : 3)
      - (b.status ? HEALTH_SEVERITY[b.status.health] : 3);
    case 'recent': return b.last_active_at - a.last_active_at;
    case 'due': return compareDue(a, b);
    case 'name': return a.name.localeCompare(b.name, locale, { numeric: true });
  }
}

/** 安静项目仍收在末行，组内同值保持汇总原序。只有真的在执行的运行才标为正在工作。 */
export function collectProjectOverview(
  summary: WorkbenchSummary,
  sort: OverviewDisplay['projects']['sort'],
  locale: LinnyaLocale,
  message: WorkbenchMessageResolver,
) {
  const active: OverviewProjectItem[] = [];
  const quiet: WorkbenchProject[] = [];
  const projects = [...summary.projects].sort((a, b) => compareProjects(a, b, sort, locale));
  for (const project of projects) {
    if (isQuietProject(project, summary.generated_at)) {
      quiet.push(project);
      continue;
    }
    const running = project.running.filter(run => run.activity.state === 'running');
    const primary = running.find(run => run.parent_run_id === null) ?? running[0];
    active.push({
      project,
      health: project.status?.health ?? null,
      staleStatusDays: project.status ? computeStaleStatusDays(project.status.updated_at, summary.generated_at) : null,
      progress: buildProjectProgress(project),
      runningTitle: primary ? primary.conversation_title ?? message('workbench.untitledConversation') : null,
    });
  }
  return { active, quiet };
}
