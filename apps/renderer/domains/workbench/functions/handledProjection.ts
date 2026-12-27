import type { WorkbenchHandled, WorkbenchSummary } from '@app/schemas/workbench';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import { activityClock, activityMidnight } from './activityTime';

export interface HandledRow {
  readonly key: string;
  readonly kind: WorkbenchHandled['kind'];
  readonly title: string;
  /** 用户当时怎么处理的。 */
  readonly verdict: string;
  readonly project: string;
  readonly time: string;
  readonly target: WorkbenchTarget;
}

export interface HandledDay {
  readonly from: number;
  readonly rows: readonly HandledRow[];
}

function verdict(item: WorkbenchHandled, t: WorkbenchMessageResolver): string {
  switch (item.kind) {
    case 'decision':
      return [
        item.option_label === null ? t('workbench.handled.choseNone') : t('workbench.handled.chose', { option: item.option_label }),
        item.note,
      ].filter(Boolean).join(' · ');
    case 'task':
      return [t(`workbench.handled.${item.outcome}`), item.note].filter(Boolean).join(' · ');
    case 'question':
      if (item.outcome !== 'answered') return t(`workbench.handled.${item.outcome}`);
      return item.answers.length
        ? t('workbench.handled.answered', { answer: item.answers.join(t('workbench.listSeparator')) })
        : t('workbench.handled.answeredCount', { count: item.question_count ?? 1 });
  }
}

function target(item: WorkbenchHandled, title: string): WorkbenchTarget {
  const projectId = item.project_id;
  if (item.kind === 'task') {
    return { kind: 'record', projectId, documentId: item.document_node_id, recordId: item.record_id, title };
  }
  return {
    kind: 'conversation', projectId, conversationId: item.conversation_id,
    ...(item.kind === 'decision' ? { decisionCardId: item.id } : {}),
  };
}

/** 接口按处理时刻从新到旧给出，这里只按本机日历分组，不重排。 */
export function handledDays(
  items: readonly WorkbenchHandled[], summary: WorkbenchSummary, t: WorkbenchMessageResolver,
): HandledDay[] {
  const projects = new Map(summary.projects.map(project => [project.project_id, project.name]));
  const days: { from: number; rows: HandledRow[] }[] = [];
  for (const item of items) {
    const from = activityMidnight(item.at);
    const title = item.title ?? t('workbench.needs.untitledTask');
    const row: HandledRow = {
      key: `${item.kind}:${item.id}`, kind: item.kind, title, verdict: verdict(item, t),
      project: projects.get(item.project_id) ?? t('workbench.project.unread'),
      time: activityClock(item.at), target: target(item, title),
    };
    const day = days[days.length - 1];
    if (day?.from === from) day.rows.push(row);
    else days.push({ from, rows: [row] });
  }
  return days;
}
