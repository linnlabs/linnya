/**
 * 周期编辑行的取值：每种重复方式各自的字段都保留，切换方式时不丢用户填过的值；
 * 调用方保存时只取当前方式需要的字段，并负责与自己的时间表合同互转。
 *
 * 七种方式与 Linnya 时间表合同（定时任务、插件的周期列）一一对应；合同增删方式时，
 * 调用方的互转函数会因为类型不再匹配而报错，提醒同步这里。
 */
export type RecurrenceKind = 'once' | 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'cron';

export interface RecurrenceDraft<Interval extends number = number> {
  readonly kind: RecurrenceKind;
  /** 本地日期 YYYY-MM-DD，一次性用；编辑行不改它（日子在调用方的月历上选）。 */
  readonly date: string;
  /** 本地钟点 HH:MM。 */
  readonly time: string;
  readonly everyHours: Interval;
  readonly minute: number;
  /** ISO 星期，1 是周一。 */
  readonly weekdays: readonly number[];
  /** 每月几号：1–28 或最后一天。 */
  readonly monthDay: number | 'last';
  readonly expression: string;
}

export interface RecurrenceFieldsProps<Interval extends number = number> {
  readonly modelValue: RecurrenceDraft<Interval>;
  /** “每小时”可选的间隔小时数，按显示顺序；由时间表合同给出。 */
  readonly hourlyIntervals: readonly Interval[];
}
