import type {
  WorkbenchActivity, WorkbenchActivityQuery, WorkbenchActivitySegment, WorkbenchProject, WorkbenchSummary,
} from '@app/schemas/workbench';
import type { ActivityDay, ActivityDocument, ActivityGroup, ActivityRow, ActivitySpan, ActivityStatus } from '../definitions/activity';
import type { OverviewNeedItem } from '../definitions/overviewProjection';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import type { WorkbenchPresentation } from '../definitions/workbenchPresentation';
import { activityMidnight, MINUTE } from './activityTime';
import { projectNeedItem } from './overviewProjection';

function documents(outputs: readonly ActivityDocument[]): ActivityDocument[] {
  return [...new Map(outputs.map(doc => [doc.document_node_id, doc])).values()];
}

/** 工作条和整行都只在汇总完成后去重一次，避免连续产出时反复复制前面所有文档。 */
function combine(spans: readonly ActivitySpan[]): ActivitySpan {
  const merged = spans.reduce((first, last) => ({
    ...last,
    start: first.start,
    actualStart: first.actualStart,
    work: first.work + last.work,
    totalWork: first.totalWork + last.totalWork,
  }));
  return spans.length === 1 ? merged : { ...merged, outputs: documents(spans.flatMap(span => span.outputs)) };
}

/** 接口按起点升序给出整段。间隔只影响条形的连贯性，永远不计入工作时长。 */
export function activityBars(
  segments: readonly WorkbenchActivitySegment[], day: WorkbenchActivityQuery, now: number, waiting: boolean,
): ActivitySpan[] {
  const groups: ActivitySpan[][] = [];
  for (const segment of segments) {
    const endTime = segment.ended_at ?? now;
    // 与读取层相同，零时长段也是一次工作，窗口不含次日零点。
    if (segment.started_at >= day.to || endTime < day.from) continue;
    const start = Math.max(day.from, segment.started_at);
    const end = Math.min(day.to, endTime);
    let status: ActivityStatus = 'completed';
    if (endTime < day.to) {
      if (segment.outcome === 'waiting') {
        if (waiting && segment === segments[segments.length - 1]) status = 'waiting';
      } else status = segment.outcome;
    }
    const span: ActivitySpan = {
      start, end, actualStart: segment.started_at, actualEnd: segment.ended_at,
      work: end - start, totalWork: endTime - segment.started_at, outputs: segment.outputs, status,
    };
    const group = groups[groups.length - 1];
    const previous = group?.[group.length - 1];
    if (group && previous && start - previous.end < 5 * MINUTE) group.push(span);
    else groups.push([span]);
  }
  return groups.map(combine);
}

/** 审批也可能来自子运行，因此只在同项目、同对话内优先匹配根运行，不能只按运行编号找。 */
function waitingNeed(project: WorkbenchProject, conversationId: string, runId: string) {
  const matches = project.needs.filter(need => (need.kind === 'question' || need.kind === 'approval')
    && need.conversation_id === conversationId);
  return matches.find(need => 'run_id' in need && need.run_id === runId) ?? matches[0];
}

function currentStep(
  project: WorkbenchProject | undefined, runId: string, status: ActivityStatus, item: OverviewNeedItem | null,
  presentation: WorkbenchPresentation, t: WorkbenchMessageResolver,
): string {
  if (status === 'running') {
    const run = project?.running.find(candidate => candidate.run_id === runId);
    return presentation.describeStep(run?.step ?? null);
  }
  if (status === 'interrupted') return t('workbench.notices.runInterrupted');
  if (item?.need.kind === 'approval') return t('workbench.running.awaitingApproval');
  if (item?.need.kind === 'question') return item.need.question_count === null
    ? t('workbench.running.awaitingAnswer')
    : t('workbench.activity.waitingQuestions', { count: item.need.question_count });
  return '';
}

function latestStart(row: ActivityRow): number {
  return row.bars[row.bars.length - 1]?.start ?? row.start;
}

/** 清单与时间线共用同一份日内事实。过去的日子不把当前的待答状态投回去。 */
export function activityDays(
  activity: WorkbenchActivity, summary: WorkbenchSummary, now: number,
  presentation: WorkbenchPresentation, t: WorkbenchMessageResolver,
): ActivityDay[] {
  const projects = new Map(summary.projects.map(project => [project.project_id, project]));
  const days: ActivityDay[] = [];
  for (let to = activity.to; to > activity.from;) {
    const from = activityMidnight(to, -1);
    const today = from <= now && now < to;
    const rows: ActivityRow[] = [];
    for (const conversation of activity.conversations) {
      const { segments, project_id: projectId, conversation_id: conversationId } = conversation;
      const last = segments[segments.length - 1];
      if (!last || (last.ended_at !== null && last.ended_at < from)) continue;
      const project = projects.get(projectId);
      const pending = today && project && last.outcome === 'waiting'
        ? waitingNeed(project, conversationId, last.run_id) : null;
      const need = pending && project
        ? projectNeedItem(projectId, project.name, pending, summary.generated_at, presentation, t) : null;
      const bars = activityBars(segments, { from, to }, now, !!need);
      if (!bars.length) continue;
      const span = combine(bars);
      rows.push({
        ...span, bars, need,
        target: { kind: 'conversation', projectId, conversationId },
        title: conversation.conversation_title ?? t('workbench.untitledConversation'),
        project: project?.name ?? t('workbench.project.unread'),
        step: currentStep(project, last.run_id, span.status, need, presentation, t),
      });
    }
    // 凌晨开工、现在还在做的对话是最新的事，按最近一次工作排，不按当天第一次开工排。
    // 正在工作的都到现在为止，再比较最近一段的起点。
    rows.sort((a, b) => b.end - a.end || latestStart(b) - latestStart(a));
    days.push({ from, to, today, rows });
    to = from;
  }
  return days;
}

export function visibleActivityRows(day: ActivityDay, ended: boolean): readonly ActivityRow[] {
  return ended ? day.rows : day.rows.filter(row => row.status === 'running' || row.status === 'waiting');
}

const ORDER: Record<ActivityStatus, number> = { running: 0, waiting: 1, completed: 2, interrupted: 2 };

/** 各行已按最近一次工作排好，这里只把正在工作和停下等你的提前。按首次出现的项目分组，项目与组内的优先级就不会错开。 */
export function activityGroups(rows: readonly ActivityRow[]): ActivityGroup[] {
  const sorted = [...rows].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const groups = new Map<string, { id: string; name: string; rows: ActivityRow[] }>();
  for (const row of sorted) {
    const id = row.target.projectId;
    const group = groups.get(id);
    if (group) group.rows.push(row);
    else groups.set(id, { id, name: row.project, rows: [row] });
  }
  return [...groups.values()];
}

export function activitySummary(day: ActivityDay, showOutputs: boolean, t: WorkbenchMessageResolver): string {
  const pieces: string[] = [];
  if (day.today) {
    const running = day.rows.filter(row => row.status === 'running').length;
    const waiting = day.rows.filter(row => row.status === 'waiting').length;
    if (running) pieces.push(t('workbench.activity.running', { count: running }));
    if (waiting) pieces.push(t('workbench.activity.waiting', { count: waiting }));
  } else if (day.rows.length) {
    pieces.push(t('workbench.activity.count', { count: day.rows.length }));
  }
  if (showOutputs) {
    const count = documents(day.rows.flatMap(row => row.outputs)).length;
    if (count) pieces.push(t('workbench.activity.outputs', { count }));
  }
  return pieces.join(' · ');
}
