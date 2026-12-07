import { formatHistoryTime, formatHistoryDateTime, formatScheduledTime, formatScheduledDate } from '@app/schemas';
import type { LinnyaLocale, UseHistoryTimeResult } from '../localization.ts';

/** 读取当前时钟与语言，使模板在切换语言或时间推进时重算。时钟的启动和释放归宿主。 */
export function createHistoryTimeView(now: UseHistoryTimeResult['now'], locale: () => LinnyaLocale): UseHistoryTimeResult {
  return {
    now,
    historyTime: value => formatHistoryTime(value, { locale: locale(), now: now.value }),
    historyDateTime: value => formatHistoryDateTime(value, { locale: locale() }),
    scheduledTime: value => formatScheduledTime(value, { locale: locale(), now: now.value }),
    scheduledDate: value => formatScheduledDate(value, { locale: locale(), now: now.value }),
  };
}
