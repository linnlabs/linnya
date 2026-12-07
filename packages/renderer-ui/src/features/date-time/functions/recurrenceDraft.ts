function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** 把本地日期与钟点合成一个 Date，给日期、时间选择器用。 */
export function localDateTimeToDate(date: string, time: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hours, minutes);
}

/** Date 的本地钟点 HH:MM。 */
export function toLocalTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 至少保留一天：取消最后一个选中的星期时不生效。 */
export function toggleRecurrenceWeekday(weekdays: readonly number[], day: number): readonly number[] {
  if (weekdays.includes(day)) {
    return weekdays.length === 1 ? weekdays : weekdays.filter(value => value !== day);
  }
  return [...weekdays, day].sort((a, b) => a - b);
}
