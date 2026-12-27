import type { LinnyaLocale } from '../definitions/locale';

export interface CalendarLabelParts {
  readonly year?: boolean;
  /** `text` 是正文写法（12月 / Dec），`full` 是标题写法（十二月 / December），`tick` 是刻度写法。 */
  readonly month?: 'text' | 'full' | 'tick';
  readonly day?: boolean;
  readonly weekday?: boolean;
}

/** 日期范围与刻度只写其中几部分（只写月、只写年、日期带星期）。单个日期用 `formatCalendarDay` 或历史时间。 */
export function formatCalendarLabel(timestamp: number, locale: LinnyaLocale, parts: CalendarLabelParts): string {
  const long = parts.month === 'full' || (parts.month === 'text' && locale === 'zh-CN');
  return new Intl.DateTimeFormat(locale, {
    ...(parts.year ? { year: 'numeric' } : {}),
    ...(parts.month ? { month: long ? 'long' : 'short' } : {}),
    ...(parts.day ? { day: 'numeric' } : {}),
    ...(parts.weekday ? { weekday: 'short' } : {}),
  }).format(timestamp);
}
