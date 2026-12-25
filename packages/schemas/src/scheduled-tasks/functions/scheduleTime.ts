import { Cron, CronPattern } from 'croner';
import {
  SCHEDULED_TASK_MIN_INTERVAL_MS,
  SCHEDULED_COMMAND_MIN_INTERVAL_MS,
  type ScheduledTaskPreviewScheduleResult,
  type ScheduledTaskSchedule,
} from '../../scheduled-tasks';

export type CompiledSchedule = { readonly cron: string; readonly localDateTime: null }
  | { readonly cron: null; readonly localDateTime: string };

export function compileSchedule(schedule: ScheduledTaskSchedule): CompiledSchedule {
  if (schedule.kind === 'once') return { cron: null, localDateTime: `${schedule.date}T${schedule.time}:00` };
  if (schedule.kind === 'cron') return { cron: schedule.expression, localDateTime: null };
  if (schedule.kind === 'hourly') return { cron: `${schedule.minute} */${schedule.every_hours} * * *`, localDateTime: null };

  const [hour, minute] = schedule.time.split(':').map(Number);
  const day = schedule.kind === 'monthly' ? (schedule.day === 'last' ? 'L' : schedule.day) : '*';
  const weekdays = schedule.kind === 'weekdays' ? '1-5'
    : schedule.kind === 'weekly' ? schedule.weekdays.map(value => value % 7).join(',') : '*';
  return { cron: `${minute} ${hour} ${day} * ${weekdays}`, localDateTime: null };
}

export function clockFor(schedule: CompiledSchedule, timezone: string): Cron {
  return new Cron(schedule.cron ?? schedule.localDateTime, { paused: true, timezone, mode: '5-part' });
}

export function nextScheduledTime(schedule: CompiledSchedule, after: number, timezone: string): number | null {
  return clockFor(schedule, timezone).nextRun(new Date(after))?.getTime() ?? null;
}

/** 只在保存和预览时枚举未来两年，分钟检查复用已编译规则。 */
export function previewSchedule(
  schedule: ScheduledTaskSchedule,
  now: number,
  timezone: string,
  clockAnomalous = false,
  execution: 'agent' | 'command' = 'agent',
): ScheduledTaskPreviewScheduleResult {
  const invalid = { ok: false, code: 'invalid_expression', message: 'Enter a valid five-field cron expression or local date.' } as const;
  if (schedule.kind === 'cron' && schedule.expression.split(/\s+/u).length !== 5) return invalid;
  if (schedule.kind === 'weekly'
    && schedule.weekdays.some((day, index, days) => index > 0 && day <= days[index - 1])) return invalid;
  if (schedule.kind === 'once') {
    const utcDate = new Date(`${schedule.date}T00:00:00Z`);
    if (!Number.isFinite(utcDate.getTime()) || utcDate.toISOString().slice(0, 10) !== schedule.date) return invalid;
  }

  let clock: Cron;
  try {
    clock = clockFor(compileSchedule(schedule), timezone);
  } catch {
    return invalid;
  }
  const reference = clockAnomalous && schedule.kind === 'once' ? Date.parse(`${schedule.date}T00:00:00Z`) - 2 * 86_400_000 : now;
  const next = clock.nextRun(new Date(reference));
  if (!next) return schedule.kind === 'once'
    ? { ok: false, code: 'in_the_past', message: 'Choose a time in the future.' }
    : { ok: false, code: 'never_runs', message: 'This cron expression has no future occurrence.' };
  const minimum = execution === 'command' ? SCHEDULED_COMMAND_MIN_INTERVAL_MS : SCHEDULED_TASK_MIN_INTERVAL_MS;
  // 同一组五分钟刻度上的时刻天然满足命令下限，避免预览时同步枚举两年共二十多万次。
  // 其余规则仍逐次检查，包括跨整点不足五分钟的表达式（如 */7）。
  if (execution === 'command' && schedule.kind === 'cron') {
    const { minute } = new CronPattern(schedule.expression, timezone, { mode: '5-part' });
    const first = minute.indexOf(1);
    if (minute.every((on, index) => !on || (index - first) % 5 === 0)) {
      return { ok: true, next_runs: clock.nextRuns(3, new Date(reference)).map(time => time.getTime()) };
    }
  }
  const horizon = new Date(now);
  horizon.setUTCFullYear(horizon.getUTCFullYear() + 2);
  const sample = [next.getTime()];
  let previous = next;
  for (let current = clock.nextRun(previous); current; current = clock.nextRun(previous)) {
    if (current <= horizon && current.getTime() - previous.getTime() < minimum) {
      return { ok: false, code: 'too_frequent', message: execution === 'command'
        ? 'Command runs must be at least five minutes apart.' : 'Scheduled runs must be at least one hour apart.' };
    }
    if (sample.length < 3) sample.push(current.getTime());
    if (current > horizon && sample.length === 3) break;
    previous = current;
  }
  return { ok: true, next_runs: sample };
}
