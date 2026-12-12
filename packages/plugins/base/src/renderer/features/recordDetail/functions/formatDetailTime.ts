import { formatHistoryTime } from '@app/schemas';

/** 详情里的改动记录和引用提醒沿用同一种本地化时间写法。 */
export function formatDetailTime(timestamp: number): string {
  const locale = typeof document === 'undefined' ? '' : document.documentElement.lang;
  return formatHistoryTime(timestamp, { locale: locale || 'zh-CN' });
}
