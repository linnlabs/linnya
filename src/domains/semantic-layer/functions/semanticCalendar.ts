/** JS 会把 2 月 30 日进位；必须先验证日历日，写入和查询才能解释为同一个时刻。 */
export function isSemanticCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(value);
}

/** 时区是明确的数值偏移。保留原串，比较用毫秒，避免 SQLite 日期函数对偏移范围的额外限制。 */
export function semanticInstantMillis(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match || !isSemanticCalendarDate(match[1])) return null;
  return Date.parse(value);
}
