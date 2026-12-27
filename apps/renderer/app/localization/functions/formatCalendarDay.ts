import { formatScheduledDate } from '@app/schemas';
import type { LinnyaLocale } from '../definitions/locale';

/** 日历分组需要独立的日期和相对日名，不能从包含时刻的历史文案截取。 */
export function formatCalendarDay(timestamp: number, now: number, locale: LinnyaLocale) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const day = new Date(timestamp);
  day.setHours(0, 0, 0, 0);
  const offset = day.getTime() === today.getTime() ? 0 : day.getTime() === yesterday.getTime() ? -1 : null;
  const label = offset === null ? '' : new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(offset, 'day');
  return {
    relative: label.charAt(0).toLocaleUpperCase(locale) + label.slice(1),
    date: formatScheduledDate(timestamp, { locale, now }),
  };
}
