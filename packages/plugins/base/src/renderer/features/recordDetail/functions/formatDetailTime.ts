import { formatHistoryTime } from '@app/schemas';
import { currentUiLocale } from '../../../shared/functions/uiLocale';

/** 详情里的改动记录和引用提醒沿用同一种本地化时间写法。 */
export function formatDetailTime(timestamp: number): string {
  return formatHistoryTime(timestamp, { locale: currentUiLocale() });
}
