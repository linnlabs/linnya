import { isRecord } from '@linnya/foundation';
import { formatScheduledTime } from '@app/schemas';
import { ScheduledTaskScheduleSchema, describeSchedule } from '@app/schemas/scheduled-tasks';
import type { JsonValue } from '@app/schemas';
import type { BaseRecurrenceDisplay } from '@plugin/base/shared';
import { formatColumnFormatMessage } from '../definitions/columnFormatMessages';
import type { GridTranslateFn } from '../definitions/gridMessages';

export interface RecurrenceDisplayOptions {
  readonly locale: string;
  readonly translate: GridTranslateFn;
  /** “今天 09:00 / 明天 09:00”的参照，默认当前时间；测试传固定值。 */
  readonly now?: Date;
}

/**
 * 周期列一格的显示文字。规则写法与定时任务页面相同（describeSchedule），下次时间用计划时刻写法
 * （formatScheduledTime：今天 09:00 / 明天 09:00 / 11月27日 周五 10:00），不另写一套。
 * 选了“下次执行时间”但这一格没有下次（一次性任务已过、不重复）时显示规则，空着反而看不出是什么。
 */
export function formatRecurrenceText(
  value: JsonValue | undefined,
  display: BaseRecurrenceDisplay | undefined,
  options: RecurrenceDisplayOptions
): string {
  if (!isRecord(value) || value.kind !== 'schedule') return '';
  const nextAt = typeof value.nextAt === 'number' ? value.nextAt : null;
  if (display === 'next' && nextAt !== null) {
    return formatScheduledTime(nextAt, {
      locale: options.locale,
      ...(options.now ? { now: options.now } : {}),
    });
  }
  const schedule = ScheduledTaskScheduleSchema.safeParse(value.schedule);
  if (!schedule.success) return formatColumnFormatMessage(options.translate, 'base.grid.recurrence.none');
  return describeSchedule(schedule.data, {
    locale: options.locale,
    ...(options.now ? { now: options.now } : {}),
  });
}
