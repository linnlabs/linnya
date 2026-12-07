import { clockFor, compileSchedule, type CompiledSchedule } from '@app/schemas/scheduled-task-clock';
export { compileSchedule, nextScheduledTime, previewSchedule, type CompiledSchedule } from '@app/schemas/scheduled-task-clock';
import {
  type ScheduledTaskRunDaysRange,
  type ScheduledTaskSchedule,
} from '@app/schemas/scheduled-tasks';

export const MINUTE_MS = 60_000;

export function createScheduleTimeZone(name: string) {
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: name, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const localMinute = (at: number) => formatter.format(at).replace(' ', 'T');
  return {
    name,
    localMinute,
    offsetAt: (at: number) => (Date.parse(`${localMinute(at)}Z`) - Math.floor(at / MINUTE_MS) * MINUTE_MS) / MINUTE_MS,
  };
}

export type ScheduleTimeZone = ReturnType<typeof createScheduleTimeZone>;

/** 这段本地日期里，从现在起会运行的日子。规则须已通过 `previewSchedule`。 */
export function scheduledRunDays(
  schedule: ScheduledTaskSchedule,
  range: ScheduledTaskRunDaysRange,
  now: number,
  timezone: string,
): string[] {
  const clock = clockFor(compileSchedule(schedule), timezone);
  const { localMinute } = createScheduleTimeZone(timezone);
  // 本地日期最早比 UTC 同一天早 14 小时开始；多算的部分按本地日期滤掉。
  const start = Math.max(now, Date.parse(`${range.from}T00:00:00Z`) - 15 * 3_600_000);
  const days = new Set<string>();
  for (let next = clock.nextRun(new Date(start)); next; next = clock.nextRun(next)) {
    const day = localMinute(next.getTime()).slice(0, 10);
    if (day > range.to) break;
    if (day >= range.from) days.add(day);
  }
  return [...days];
}

/** 高水位与运行记录同事务提交。休眠很久时只保留时刻边界和次数。 */
export function elapsedScheduledTimes(
  schedule: CompiledSchedule,
  after: number,
  now: number,
  timezone: string,
  include: (at: number) => boolean = () => true,
): { count: number; latest: number; preceding: number | null } | null {
  if (now <= after) return null;
  const clock = clockFor(schedule, timezone);
  let count = 0;
  let preceding: number | null = null;
  let latest = after;
  for (let next = clock.nextRun(new Date(after)); next && next.getTime() <= now; next = clock.nextRun(next)) {
    if (!include(next.getTime())) continue;
    preceding = count > 0 ? latest : null;
    latest = next.getTime();
    count++;
  }
  return count === 0 ? null : { count, latest, preceding };
}
