import { formatAgentTimestamp } from '@app/schemas';
import type { ProjectWorkItemPeriod } from '@linnya/plugin-host-contract/backend/projectWorkItems';

/** 切换夏令时的一天可能只有 23 小时或长达 25 小时，按本机日历取昨天零点。 */
export function projectWorkPeriod(now: number): ProjectWorkItemPeriod {
  const date = new Date(now);
  return {
    today: formatAgentTimestamp(now).slice(0, 10),
    completedSince: new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1).getTime(),
  };
}
