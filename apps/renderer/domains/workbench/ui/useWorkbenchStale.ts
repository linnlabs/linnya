import { inject, type ComputedRef } from 'vue';
import { WORKBENCH_STALE_KEY } from '../definitions/workbenchPresentation';

/** 最近一次整次重读是否失败，由整页视图提供。 */
export function useWorkbenchStale(): ComputedRef<boolean> {
  const stale = inject(WORKBENCH_STALE_KEY);
  if (!stale) throw new Error('工作台未提供读取新鲜度');
  return stale;
}
