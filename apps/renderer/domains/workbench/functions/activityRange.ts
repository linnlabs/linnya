import type { WorkbenchActivityBucket, WorkbenchActivityQuery } from '@app/schemas/workbench';
import type { ActivityScale } from '../definitions/overviewDisplay';
import { activityMidnight } from './activityTime';

/** 一周分到每三小时能看出作息，一个月按天，一年按周。再细每格就窄到点不中。 */
export const ACTIVITY_BUCKETS: Readonly<Record<Exclude<ActivityScale, 'day'>, WorkbenchActivityBucket>> = {
  week: 'three_hours', month: 'day', year: 'week',
};

export interface ActivityRange extends WorkbenchActivityQuery {
  /** 到今天为止的最近一段。其余都落在整周、整月、整年上。 */
  readonly recent: boolean;
  readonly previous: number;
  readonly next: number | null;
}

function periodStart(scale: ActivityScale, at: number): number {
  const date = new Date(at);
  switch (scale) {
    case 'day': return activityMidnight(at);
    case 'week': return activityMidnight(at, -((date.getDay() + 6) % 7));
    case 'month': return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
    case 'year': return new Date(date.getFullYear(), 0, 1).getTime();
  }
}

function periodEnd(scale: ActivityScale, start: number): number {
  const date = new Date(start);
  switch (scale) {
    case 'day': return activityMidnight(start, 1);
    case 'week': return activityMidnight(start, 7);
    case 'month': return new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime();
    case 'year': return new Date(date.getFullYear() + 1, 0, 1).getTime();
  }
}

/** 最近一段总是盖住今天所在的整周、整月、整年，选中其中任何一天都能看到。 */
function recentStart(scale: ActivityScale, today: number): number {
  const date = new Date(today);
  const year = date.getFullYear();
  const month = date.getMonth();
  switch (scale) {
    case 'day': return today;
    case 'week': return activityMidnight(today, -6);
    case 'month': {
      // 上个月没有这一天时取它的最后一天，否则日期会顺延到本月，丢掉月初几天。
      const last = new Date(year, month, 0).getDate();
      return new Date(year, month - 1, Math.min(date.getDate(), last) + 1).getTime();
    }
    // 每格一周，从周一开始才不会让第一格只有几天。
    case 'year': return periodStart('week', new Date(year - 1, month, date.getDate() + 1).getTime());
  }
}

export function activityRange(scale: ActivityScale, selected: number | null, today: number): ActivityRange {
  const start = periodStart(scale, selected ?? today);
  const end = periodEnd(scale, start);
  const recent = end > today;
  return {
    recent,
    from: recent ? recentStart(scale, today) : start,
    to: recent ? activityMidnight(today, 1) : end,
    previous: periodStart(scale, activityMidnight(start, -1)),
    next: recent ? null : end,
  };
}

/** 清单每次读七天，从给定的这一天往前数。 */
export function activityLogWindow(last: number): WorkbenchActivityQuery {
  return { from: activityMidnight(last, -6), to: activityMidnight(last, 1) };
}

export interface ActivityBand {
  readonly index: number;
  readonly count: number;
}

/** 周六周日的格子。相邻的合成一块，中间不露缝。 */
export function activityRestDays(edges: readonly number[]): ActivityBand[] {
  const bands: { index: number; count: number }[] = [];
  edges.slice(0, -1).forEach((edge, index) => {
    if (new Date(edge).getDay() % 6 !== 0) return;
    const last = bands[bands.length - 1];
    if (last && last.index + last.count === index) last.count += 1;
    else bands.push({ index, count: 1 });
  });
  return bands;
}
