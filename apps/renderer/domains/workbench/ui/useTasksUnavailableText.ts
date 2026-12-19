import { computed, inject } from 'vue';
import { WORKBENCH_UNAVAILABLE_KEY } from '../definitions/workbenchPresentation';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

/** 任务数给不出来的两种原因：提供任务的插件没启用，或这次没读到。后者会自己恢复，前者要用户去启用。 */
export function useTasksUnavailableText() {
  const unavailable = inject(WORKBENCH_UNAVAILABLE_KEY);
  if (!unavailable) throw new Error('工作台未提供读取状态');
  const { workbenchMessage } = useWorkbenchLocalization();
  return computed(() => workbenchMessage(
    unavailable.value.includes('tasks') ? 'workbench.tasks.unavailable' : 'workbench.tasks.disabled',
  ));
}
