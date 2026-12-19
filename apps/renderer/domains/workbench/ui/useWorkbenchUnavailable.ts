import { inject, type ComputedRef } from 'vue';
import type { WorkbenchSource } from '@app/schemas/workbench';
import { WORKBENCH_UNAVAILABLE_KEY } from '../definitions/workbenchPresentation';

/** 这次没读到的来源，由整页视图提供。 */
export function useWorkbenchUnavailable(): ComputedRef<readonly WorkbenchSource[]> {
  const unavailable = inject(WORKBENCH_UNAVAILABLE_KEY);
  if (!unavailable) throw new Error('工作台未提供读取状态');
  return unavailable;
}
