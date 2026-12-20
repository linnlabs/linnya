import type {
  WorkbenchNeed,
  WorkbenchOutput,
  WorkbenchProject,
  WorkbenchProjectHealth,
  WorkbenchSummary,
} from '@app/schemas/workbench';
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

export interface OverviewNeedItem {
  readonly key: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly need: WorkbenchNeed;
  readonly isBlocking: boolean;
  readonly priorityTier: 0 | 1 | 2 | 3;
  readonly title: string;
  /** 侧栏待办行精简补充：仅提问的题数与决策的推荐项；任务与命令审批留空。 */
  readonly compactSupplement: string | null;
  readonly approvalReason: string | null;
  readonly waitingText: string;
  readonly shortWaitingText: string;
  readonly openTarget: WorkbenchTarget;
  readonly openActionLabel: string;
}

export type OverviewNeedGroupKey = 'blocking' | 'decision' | 'handoff' | 'review';

export interface OverviewNeedGroup {
  readonly key: OverviewNeedGroupKey;
  readonly title: string;
  readonly warningDot: boolean;
  readonly defaultVisibleCount: number | null;
  readonly items: readonly OverviewNeedItem[];
}

export interface OverviewNeedGroupSlice {
  readonly visible: readonly OverviewNeedItem[];
  readonly hiddenCount: number;
  readonly canToggle: boolean;
}

export type OverviewProjectProgress =
  | {
    readonly state: 'ready';
    readonly done: number;
    readonly total: number;
    readonly ratio: number;
    readonly overdueCount: number;
    readonly dueSoonCount: number;
  }
  | { readonly state: 'unavailable' };

export type OverviewProjectFoot =
  | {
    readonly kind: 'interruption';
    readonly title: string;
    readonly stateText: string;
  }
  | {
    readonly kind: 'running';
    readonly title: string;
    readonly stateText: string;
  }
  | {
    readonly kind: 'output';
    readonly outputKey: string;
    readonly title: string;
    readonly at: number;
  };

export interface OverviewProjectItem {
  readonly project: WorkbenchProject;
  readonly health: WorkbenchProjectHealth | null;
  readonly summaryLine: string | null;
  readonly staleStatusDays: number | null;
  readonly progress: OverviewProjectProgress | null;
  readonly foot: OverviewProjectFoot | null;
}

export interface OverviewOutputItem {
  readonly key: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly documentId: string;
  readonly documentType: string;
  readonly rawTitle: string;
  readonly title: string;
  readonly at: number;
  readonly openTarget: WorkbenchTarget;
}

export interface OverviewSinceYesterday {
  readonly completedCount: number;
  readonly recentOutputCount: number;
  readonly outputs: readonly OverviewOutputItem[];
}

export function buildNeedKey(projectId: string, need: Pick<WorkbenchNeed, 'kind' | 'id'>): string {
  return `${projectId}:${need.kind}:${need.id}`;
}

export function buildOutputKey(projectId: string, documentId: string): string {
  return `${projectId}:${documentId}`;
}

export function stripDocumentExtension(title: string): string {
  const cleaned = title.replace(EXTENSION_PATTERN, '').trim();
  return cleaned.length > 0 ? cleaned : title;
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/^\s*#{1,6}\s+/u, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/u, '')
    .replace(/^\s*>\s*/u, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/`([^`]+)`/gu, '$1')
    .replace(/(\*\*|__|\*|_)/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function firstSentenceOf(text: string): string {
  const match = /^.+?(?:[。！？]|[.!?](?=\s|$))/u.exec(text);
  return (match ? match[0] : text).trim();
}

/** 从进展文档的 Markdown 摘录中取第一句纯文字（优先跳过纯标题行，无正文时回退标题）。 */
export function extractFirstPlainSentence(markdown: string | null | undefined): string | null {
  if (!markdown) return null;
  let headingFallback: string | null = null;
  for (const rawLine of markdown.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const isHeading = /^#{1,6}\s+/u.test(trimmed);
    const cleaned = stripInlineMarkdown(trimmed);
    if (!cleaned) continue;
    if (isHeading) {
      headingFallback ??= cleaned;
      continue;
    }
    return firstSentenceOf(cleaned);
  }
  return headingFallback ? firstSentenceOf(headingFallback) : null;
}

export function computeStaleStatusDays(updatedAt: number, now: number): number | null {
  const elapsed = now - updatedAt;
  if (elapsed <= STALE_STATUS_THRESHOLD_MS) return null;
  return Math.max(4, Math.floor(elapsed / DAY_MS));
}

export function formatWaitingDuration(
  since: number,
  now: number,
  message: WorkbenchMessageResolver,
): string {
  const elapsed = Math.max(0, now - since);
  if (elapsed < MINUTE_MS) return message('workbench.wait.longUnderMinute');
  if (elapsed < HOUR_MS) {
    return message('workbench.wait.longMinutes', { count: Math.max(1, Math.floor(elapsed / MINUTE_MS)) });
  }
  if (elapsed < 23.5 * HOUR_MS) {
    return message('workbench.wait.longHours', { count: Math.max(1, Math.round(elapsed / HOUR_MS)) });
  }
  return message('workbench.wait.longDays', { count: Math.max(1, Math.round(elapsed / DAY_MS)) });
}

export function formatWaitingShort(
  since: number,
  now: number,
  message: WorkbenchMessageResolver,
): string {
  const elapsed = Math.max(0, now - since);
  if (elapsed < MINUTE_MS) return message('workbench.wait.justNow');
  if (elapsed < HOUR_MS) {
    return message('workbench.wait.minutes', { count: Math.max(1, Math.floor(elapsed / MINUTE_MS)) });
  }
  if (elapsed < 23.5 * HOUR_MS) {
    return message('workbench.wait.hours', { count: Math.max(1, Math.round(elapsed / HOUR_MS)) });
  }
  return message('workbench.wait.days', { count: Math.max(1, Math.round(elapsed / DAY_MS)) });
}

function resolveNeedTier(need: WorkbenchNeed): 0 | 1 | 2 | 3 {
  if (need.kind === 'question' || need.kind === 'approval') return 0;
  if (need.kind === 'decision') return 1;
  if (need.kind === 'task' && (need.cause === 'returned' || need.cause === 'unclaimed')) return 2;
  return 3;
}

export function buildNeedOpenTarget(projectId: string, need: WorkbenchNeed): WorkbenchTarget {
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
  const priorityTier = resolveNeedTier(need);
  let title: string;
  let compactSupplement: string | null = null;
  let approvalReason: string | null = null;

  switch (need.kind) {
    case 'question':
      title = need.title;
      if (need.question_count !== null) {
        compactSupplement = message('workbench.needs.questionCount', { count: need.question_count });
      }
      break;
    case 'approval':
      approvalReason = need.reason === null ? null : presentation.describeApprovalReason(need.reason);
      title = need.description ?? approvalReason ?? message('workbench.needs.approvalUntitled');
      break;
    case 'decision':
      title = need.card.title;
      if (need.card.recommended_label) {
        compactSupplement = message('workbench.needs.recommended', { option: need.card.recommended_label });
      }
      break;
    case 'task':
      title = need.title ?? message('workbench.needs.untitledTask');
      break;
  }

  return {
    key: buildNeedKey(projectId, need),
    projectId,
    projectName,
    need,
    isBlocking: priorityTier === 0,
    priorityTier,
    title,
    compactSupplement,
    approvalReason,
    waitingText: formatWaitingDuration(need.since, now, message),
    shortWaitingText: formatWaitingShort(need.since, now, message),
    openTarget: buildNeedOpenTarget(projectId, need),
    openActionLabel: need.kind === 'task'
      ? message('workbench.needs.openTask')
      : message('workbench.needs.openConversation'),
  };
}

export function collectSortedNeeds(
  summary: WorkbenchSummary,
  presentation: WorkbenchPresentation,
  message: WorkbenchMessageResolver,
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
    if (a.priorityTier !== b.priorityTier) return a.priorityTier - b.priorityTier;
    return a.need.since - b.need.since;
  });
  return items;
}

export function groupOverviewNeeds(
  needs: readonly OverviewNeedItem[],
  message: WorkbenchMessageResolver,
): readonly OverviewNeedGroup[] {
  const blocking: OverviewNeedItem[] = [];
  const decision: OverviewNeedItem[] = [];
  const handoff: OverviewNeedItem[] = [];
  const review: OverviewNeedItem[] = [];

  for (const item of needs) {
    if (item.priorityTier === 0) blocking.push(item);
    else if (item.priorityTier === 1) decision.push(item);
    else if (item.priorityTier === 2) handoff.push(item);
    else review.push(item);
  }

  const groups: OverviewNeedGroup[] = [
    {
      key: 'blocking',
      title: message('workbench.needs.group.blocking'),
      warningDot: true,
      defaultVisibleCount: null,
      items: blocking,
    },
    {
      key: 'decision',
      title: message('workbench.needs.group.decision'),
      warningDot: false,
      defaultVisibleCount: null,
      items: decision,
    },
    {
      key: 'handoff',
      title: message('workbench.needs.group.handoff'),
      warningDot: false,
      defaultVisibleCount: null,
      items: handoff,
    },
    {
      key: 'review',
      title: message('workbench.needs.group.review'),
      warningDot: false,
      defaultVisibleCount: 4,
      items: review,
    },
  ];

  return groups.filter(group => group.items.length > 0);
}

/** 只多出一件时直接显示，多出两件及以上才折叠（“再显示 1 件”本身占一行，没有折叠价值）。 */
export function sliceNeedGroupItems(
  group: OverviewNeedGroup,
  expanded: boolean,
): OverviewNeedGroupSlice {
  if (group.defaultVisibleCount === null) {
    return { visible: group.items, hiddenCount: 0, canToggle: false };
  }
  const overflow = group.items.length - group.defaultVisibleCount;
  if (overflow < 2) {
    return { visible: group.items, hiddenCount: 0, canToggle: false };
  }
  if (expanded) {
    return { visible: group.items, hiddenCount: 0, canToggle: true };
  }
  return {
    visible: group.items.slice(0, group.defaultVisibleCount),
    hiddenCount: overflow,
    canToggle: true,
  };
}

/** 进度总数沿用 counts 各项相加（已不含已取消）。 */
export function buildProjectProgress(project: WorkbenchProject): OverviewProjectProgress | null {
  if (project.tasks.state === 'no_table') return null;
  if (project.tasks.state === 'unavailable') return { state: 'unavailable' };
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

function buildProjectFoot(
  project: WorkbenchProject,
  presentation: WorkbenchPresentation,
  message: WorkbenchMessageResolver,
): OverviewProjectFoot | null {
  const interruption = project.notices.find(
    notice => notice.kind === 'run_failed' || notice.kind === 'run_interrupted',
  );
  if (interruption) {
    return {
      kind: 'interruption',
      title: interruption.title ?? message('workbench.untitledConversation'),
      stateText: message(
        interruption.kind === 'run_failed' ? 'workbench.notices.runFailed' : 'workbench.notices.runInterrupted',
      ),
    };
  }

  if (project.running.length > 0) {
    const primary = project.running.find(run => run.parent_run_id === null) ?? project.running[0];
    if (primary) {
      let stateText: string;
      switch (primary.activity.state) {
        case 'awaiting_answer':
          stateText = message('workbench.running.awaitingAnswer');
          break;
        case 'awaiting_approval':
          stateText = message('workbench.running.awaitingApproval');
          break;
        case 'interrupted':
          stateText = message('workbench.running.paused');
          break;
        case 'unavailable':
          stateText = message('workbench.running.unavailable');
          break;
        default:
          stateText = presentation.describeStep(primary.step);
          break;
      }
      return {
        kind: 'running',
        title: primary.conversation_title ?? message('workbench.untitledConversation'),
        stateText,
      };
    }
  }

  const nonProgress = project.outputs.find(
    output => output.document_node_id !== project.progress?.document_node_id,
  );
  const latest = nonProgress ?? project.outputs[0];
  if (latest) {
    return {
      kind: 'output',
      outputKey: buildOutputKey(project.project_id, latest.document_node_id),
      title: stripDocumentExtension(latest.title),
      at: latest.at,
    };
  }

  return null;
}

export interface OverviewProjectsSplit {
  readonly active: readonly OverviewProjectItem[];
  readonly quiet: readonly WorkbenchProject[];
  readonly shownFootOutputKeys: ReadonlySet<string>;
}

export function collectProjectOverview(
  summary: WorkbenchSummary,
  presentation: WorkbenchPresentation,
  message: WorkbenchMessageResolver,
): OverviewProjectsSplit {
  const active: OverviewProjectItem[] = [];
  const quiet: WorkbenchProject[] = [];
  const shownFootOutputKeys = new Set<string>();
  const originalOrder = new Map<string, number>();

  summary.projects.forEach((project, index) => {
    originalOrder.set(project.project_id, index);
    if (isQuietProject(project, summary.generated_at)) {
      quiet.push(project);
      return;
    }

    const health = project.status?.health ?? null;
    const summaryLine = project.status
      ? project.status.headline
      : extractFirstPlainSentence(project.progress?.excerpt_markdown);
    const staleStatusDays = project.status
      ? computeStaleStatusDays(project.status.updated_at, summary.generated_at)
      : null;
    const foot = buildProjectFoot(project, presentation, message);
    if (foot?.kind === 'output') {
      shownFootOutputKeys.add(foot.outputKey);
    }

    active.push({
      project,
      health,
      summaryLine,
      staleStatusDays,
      progress: buildProjectProgress(project),
      foot,
    });
  });

  active.sort((a, b) => {
    const rankA = a.health === null ? 3 : HEALTH_SEVERITY[a.health];
    const rankB = b.health === null ? 3 : HEALTH_SEVERITY[b.health];
    if (rankA !== rankB) return rankA - rankB;
    return (originalOrder.get(a.project.project_id) ?? 0) - (originalOrder.get(b.project.project_id) ?? 0);
  });

  return { active, quiet, shownFootOutputKeys };
}

function buildOutputItem(project: WorkbenchProject, output: WorkbenchOutput): OverviewOutputItem {
  return {
    key: buildOutputKey(project.project_id, output.document_node_id),
    projectId: project.project_id,
    projectName: project.name,
    documentId: output.document_node_id,
    documentType: output.document_type,
    rawTitle: output.title,
    title: stripDocumentExtension(output.title),
    at: output.at,
    openTarget: {
      kind: 'document',
      projectId: project.project_id,
      documentId: output.document_node_id,
      title: output.title,
    },
  };
}

export function collectSinceYesterday(
  summary: WorkbenchSummary,
  excludeOutputKeys: ReadonlySet<string>,
  limit = 3,
): OverviewSinceYesterday {
  let completedCount = 0;
  let recentOutputCount = 0;
  const seenKeys = new Set<string>(excludeOutputKeys);
  const progressDocKeys = new Set<string>();
  const candidates: OverviewOutputItem[] = [];

  for (const project of summary.projects) {
    if (project.tasks.state === 'ready') {
      completedCount += project.tasks.completed_count;
    }
    recentOutputCount += project.recent_output_count;

    if (project.progress) {
      progressDocKeys.add(buildOutputKey(project.project_id, project.progress.document_node_id));
    }

    for (const output of project.outputs) {
      if (output.at < summary.since) continue;
      const key = buildOutputKey(project.project_id, output.document_node_id);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      candidates.push(buildOutputItem(project, output));
    }
  }

  const substantive = candidates.filter(item => !progressDocKeys.has(item.key));
  const pool = (substantive.length >= limit ? substantive : candidates)
    .slice()
    .sort((a, b) => b.at - a.at);

  const picked: OverviewOutputItem[] = [];
  const seenProjects = new Set<string>();
  const overflow: OverviewOutputItem[] = [];

  for (const item of pool) {
    if (!seenProjects.has(item.projectId)) {
      seenProjects.add(item.projectId);
      picked.push(item);
    } else {
      overflow.push(item);
    }
    if (picked.length >= limit) break;
  }

  for (const item of overflow) {
    if (picked.length >= limit) break;
    picked.push(item);
  }

  return {
    completedCount,
    recentOutputCount,
    outputs: picked.slice(0, limit),
  };
}
