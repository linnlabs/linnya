import { formatCalendarDay, type LinnyaLocale } from '@app/localization';
import type { WorkbenchActivityTotals } from '@app/schemas/workbench';
import type { ActivityScale } from '../definitions/overviewDisplay';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import type { ActivityRange } from './activityRange';
import { activityClock, activityDuration, activityMidnight, HOUR } from './activityTime';

const SEPARATOR = ' – ';

function dateText(at: number, locale: LinnyaLocale, year: boolean, weekday: boolean): string {
  return new Intl.DateTimeFormat(locale, {
    month: locale === 'zh-CN' ? 'long' : 'short', day: 'numeric',
    ...(weekday ? { weekday: 'short' as const } : {}), ...(year ? { year: 'numeric' as const } : {}),
  }).format(at);
}

function sameYear(a: number, b: number): boolean {
  return new Date(a).getFullYear() === new Date(b).getFullYear();
}

/** 带星期的日期，不是今年时带年份。 */
export function activityDayText(at: number, now: number, locale: LinnyaLocale): string {
  return dateText(at, locale, !sameYear(at, now), true);
}

function between(from: number, to: number, now: number, locale: LinnyaLocale): string {
  const last = activityMidnight(to, -1);
  // 跨年时两头都写年份。只写前一个，“2025年12月15日 – 12月20日”会被看成五天。
  const year = !sameYear(from, last) || !sameYear(from, now);
  return [from, last].map(at => dateText(at, locale, year, false)).join(SEPARATOR);
}

/** 页头的日期。相对说法和具体日期分开给，两者字重不同。 */
export function activityRangeLabel(
  scale: ActivityScale, range: ActivityRange, today: number, locale: LinnyaLocale, t: WorkbenchMessageResolver,
): { readonly relative: string; readonly date: string } {
  if (scale === 'day') {
    const day = formatCalendarDay(range.from, today, locale);
    return day.relative ? day : { relative: '', date: activityDayText(range.from, today, locale) };
  }
  if (range.recent) return { relative: t(`workbench.range.${scale}`), date: between(range.from, range.to, today, locale) };
  if (scale === 'week') return { relative: '', date: between(range.from, range.to, today, locale) };
  return { relative: '', date: new Intl.DateTimeFormat(locale, {
    year: 'numeric', ...(scale === 'month' ? { month: 'long' as const } : {}),
  }).format(range.from) };
}

/** 一格代表的时间。一周的格子是钟点，一个月的是一天，一年的是一周。 */
export function activityCellTitle(
  scale: ActivityScale, from: number, to: number, now: number, locale: LinnyaLocale,
): string {
  if (scale === 'year') return between(from, to, now, locale);
  const day = activityDayText(from, now, locale);
  if (scale === 'month') return day;
  return `${day} ${activityClock(from)}${SEPARATOR}${to === activityMidnight(from, 1) ? '24:00' : activityClock(to)}`;
}

export interface ActivityRangeTick {
  readonly index: number;
  /** 到下一个刻度或图表右边有几格，就是日期能用的宽度。 */
  readonly span: number;
  readonly label: string;
}

export function activityRangeTicks(
  scale: ActivityScale, edges: readonly number[], today: number, locale: LinnyaLocale,
): ActivityRangeTick[] {
  const text = (at: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options).format(at);
  const count = edges.length - 1;
  return edges.slice(0, -1).flatMap((edge, index): Omit<ActivityRangeTick, 'span'>[] => {
    const date = new Date(edge);
    if (scale === 'week') {
      if (activityMidnight(edge) !== edge) return [];
      const label = edge === today ? formatCalendarDay(edge, today, locale).relative
        : `${text(edge, { weekday: 'short' })} ${date.getDate()}`;
      return [{ index, label }];
    }
    if (scale === 'month') return date.getDay() === 1 ? [{ index, label: text(edge, { month: 'short', day: 'numeric' }) }] : [];
    const before = edges[index - 1];
    // 一格是一周，月份写在这个月第一个周一所在的格上。整年视图从 1 月 1 日起，第一格就是 1 月。
    const starts = before === undefined ? date.getDate() === 1 : new Date(before).getMonth() !== date.getMonth();
    if (!starts) return [];
    return [{ index, label: text(edge, before !== undefined && date.getMonth() === 0 ? { year: 'numeric' } : { month: 'short' }) }];
  }).map((tick, index, ticks) => ({ ...tick, span: (ticks[index + 1]?.index ?? count) - tick.index }));
}

/** 一列里逐行比较，只写到小时。精确到分的时长在悬停里。 */
export function activityHours(ms: number, t: WorkbenchMessageResolver): string {
  return ms < HOUR ? activityDuration(ms, t) : t('workbench.activity.hours', { count: Math.round(ms / HOUR) });
}

export function activityTotalsText(totals: WorkbenchActivityTotals, outputs: boolean, t: WorkbenchMessageResolver): string {
  const { rows } = totals;
  if (!rows.length) return '';
  const documents = outputs ? rows.reduce((sum, row) => sum + row.output_count, 0) : 0;
  return [
    t('workbench.activity.projects', { count: rows.length }),
    t('workbench.activity.worked', { duration: activityHours(rows.reduce((sum, row) => sum + row.work_ms, 0), t) }),
    documents && t('workbench.activity.outputs', { count: documents }),
  ].filter(Boolean).join(' · ');
}
