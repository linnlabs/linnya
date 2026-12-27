import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

/** 本地日历的相邻两个零点可能相差 23 或 25 小时。 */
export function activityMidnight(at: number, offset = 0): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime();
}

/** 记录和刻度需要固定的 24 小时制钟点，不能换成“刚刚”。 */
export function activityClock(at: number): string {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function activityDuration(ms: number, t: WorkbenchMessageResolver): string {
  if (ms < MINUTE) return t('workbench.activity.underMinute');
  const minutes = Math.round(ms / MINUTE);
  const hours = Math.floor(minutes / 60);
  return [
    hours && t('workbench.activity.hours', { count: hours }),
    minutes % 60 && t('workbench.activity.minutes', { count: minutes % 60 }),
  ].filter(Boolean).join(' ');
}
