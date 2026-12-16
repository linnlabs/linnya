import { semanticInstantMillis } from '../../../functions/semanticCalendar';

/** 仅折叠宽度字符，避免把编号中的圈号、上标和普通数字混为一谈。时刻按绝对时间比较。 */
export function recordUniqueKey(type: string, ignoreCase: number, value: unknown): string | null {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') return null;
  if (type === 'datetime') {
    const millis = semanticInstantMillis(value);
    if (millis !== null) return String(millis);
  }
  const text = value.replace(/[\uFF01-\uFFEF\u3000]+/gu, part => part.normalize('NFKC')).trim();
  if (!text) return null;
  return type === 'text' && ignoreCase ? text.toLowerCase() : text;
}
