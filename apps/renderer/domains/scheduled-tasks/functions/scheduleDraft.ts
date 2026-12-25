import type { RecurrenceDraft } from '@linnya/renderer-ui';
import {
  presetFromCron,
  SCHEDULED_TASK_HOURLY_INTERVALS,
  type ScheduledTaskSchedule,
} from '@app/schemas/scheduled-tasks';

export type HourlyInterval = (typeof SCHEDULED_TASK_HOURLY_INTERVALS)[number];

/** 本地命令快捷分钟间隔；其余间隔通过完整周期或自定义 cron 表达。 */
export const COMMAND_MINUTE_PRESETS = [5, 10, 15, 30] as const;
export type CommandMinuteInterval = (typeof COMMAND_MINUTE_PRESETS)[number];
export type CommandMinutePreset = `every_${CommandMinuteInterval}m`;
export type CommandScheduleMode = CommandMinutePreset | 'recurrence';

const EVERY_MINUTES_CRON = /^\*\/(\d{1,2})\s+\*\s+\*\s+\*\s+\*$/u;

/** 识别本地命令的每 N 分钟 cron（5–59 分钟），用于列表、详情和表单快捷选项展示。 */
export function parseEveryMinutesCron(expression: string): number | null {
  const match = EVERY_MINUTES_CRON.exec(expression.trim());
  if (!match) return null;
  const minutes = Number(match[1]);
  return Number.isInteger(minutes) && minutes >= 5 && minutes <= 59 ? minutes : null;
}

export function cronExpressionForMinutePreset(preset: CommandMinutePreset): string {
  switch (preset) {
    case 'every_5m': return '*/5 * * * *';
    case 'every_10m': return '*/10 * * * *';
    case 'every_15m': return '*/15 * * * *';
    case 'every_30m': return '*/30 * * * *';
  }
}

export function commandScheduleModeFromSchedule(schedule: ScheduledTaskSchedule | null): CommandScheduleMode {
  if (schedule?.kind !== 'cron') return 'recurrence';
  switch (parseEveryMinutesCron(schedule.expression)) {
    case 5: return 'every_5m';
    case 10: return 'every_10m';
    case 15: return 'every_15m';
    case 30: return 'every_30m';
    default: return 'recurrence';
  }
}

export function applyCommandScheduleMode(draft: ScheduleDraft, mode: CommandScheduleMode): ScheduleDraft {
  if (mode === 'recurrence') return draft;
  return { ...draft, kind: 'cron', expression: cronExpressionForMinutePreset(mode) };
}

/**
 * 编辑表单里的时间表草稿，就是周期编辑行（`RecurrenceFields`）的取值：每种重复方式各自的字段都保留，
 * 切换方式时不丢用户填过的值，保存时只取当前方式需要的字段。
 */
export type ScheduleDraft = RecurrenceDraft<HourlyInterval>;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function toLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 这一天所在月份的首尾两天。 */
export function toLocalMonthRange(date: Date): { readonly from: string; readonly to: string } {
  const year = date.getFullYear();
  const month = date.getMonth();
  return { from: toLocalDate(new Date(year, month, 1)), to: toLocalDate(new Date(year, month + 1, 0)) };
}

/**
 * 新任务默认每个工作日 9:00；一次性默认明天。与预设等价的 cron 按那个预设打开，
 * 保存时存成预设；表达式仍留在草稿里，切回“自定义”能看到原写法。
 */
export function createScheduleDraft(schedule: ScheduledTaskSchedule | null, now: Date): ScheduleDraft {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const isoToday = ((now.getDay() + 6) % 7) + 1;
  const base: ScheduleDraft = {
    kind: 'weekdays',
    date: toLocalDate(tomorrow),
    time: '09:00',
    everyHours: 1,
    minute: 0,
    weekdays: [isoToday],
    monthDay: 1,
    expression: '0 9 * * 1-5',
  };
  if (!schedule) return base;
  switch (schedule.kind) {
    case 'once':
      return { ...base, kind: 'once', date: schedule.date, time: schedule.time };
    case 'hourly':
      return { ...base, kind: 'hourly', everyHours: schedule.every_hours, minute: schedule.minute };
    case 'daily':
    case 'weekdays':
      return { ...base, kind: schedule.kind, time: schedule.time };
    case 'weekly':
      return { ...base, kind: 'weekly', weekdays: [...schedule.weekdays], time: schedule.time };
    case 'monthly':
      return { ...base, kind: 'monthly', monthDay: schedule.day, time: schedule.time };
    case 'cron': {
      const preset = presetFromCron(schedule.expression);
      return preset
        ? { ...createScheduleDraft(preset, now), expression: schedule.expression }
        : { ...base, kind: 'cron', expression: schedule.expression };
    }
  }
}

export function scheduleFromDraft(draft: ScheduleDraft): ScheduledTaskSchedule {
  switch (draft.kind) {
    case 'once':
      return { kind: 'once', date: draft.date, time: draft.time };
    case 'hourly':
      return { kind: 'hourly', every_hours: draft.everyHours, minute: draft.minute };
    case 'daily':
      return { kind: 'daily', time: draft.time };
    case 'weekdays':
      return { kind: 'weekdays', time: draft.time };
    case 'weekly':
      return { kind: 'weekly', weekdays: [...new Set(draft.weekdays)].sort((a, b) => a - b), time: draft.time };
    case 'monthly':
      return { kind: 'monthly', day: draft.monthDay, time: draft.time };
    case 'cron':
      return { kind: 'cron', expression: draft.expression.trim().replace(/\s+/gu, ' ') };
  }
}
