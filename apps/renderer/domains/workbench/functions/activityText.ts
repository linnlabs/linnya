import type { ActivityRow, ActivitySpan, ActivityStatus } from '../definitions/activity';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import { activityClock, activityDuration, activityMidnight } from './activityTime';

export function activityStateText(status: ActivityStatus, t: WorkbenchMessageResolver): string {
  switch (status) {
    case 'running': return t('workbench.field.running');
    case 'waiting': return t('workbench.needs.group.blocking');
    case 'interrupted': return t('workbench.notices.runInterrupted');
    case 'completed': return t('workbench.activity.completed');
  }
}

/** 跨日时完整标出真实日期。条的提示给整段工作时长，清单只累计本日交集。 */
export function activityDescription(
  row: ActivityRow, span: ActivitySpan, outputs: boolean, t: WorkbenchMessageResolver,
  dateTime: (at: number) => string,
) {
  const midnight = activityMidnight(span.start);
  const clock = (at: number) => activityMidnight(at) === midnight ? activityClock(at) : dateTime(at);
  const when = t('workbench.activity.interval', {
    start: clock(span.actualStart), end: span.actualEnd === null ? t('workbench.activity.now') : clock(span.actualEnd),
    duration: activityDuration(span.totalWork, t),
  });
  const count = outputs ? span.outputs.length : 0;
  const status = activityStateText(span.status, t);
  const label = [row.title, when, status, count && t('workbench.activity.outputs', { count })].filter(Boolean).join(' · ');
  return { label, when };
}
