import { computed } from 'vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchUnavailable } from './useWorkbenchUnavailable';

/** 任务数给不出来的两种原因：提供任务的插件没启用，或这次没读到。后者会自己恢复，前者要用户去启用。 */
export function useTasksUnavailableText() {
  const unavailable = useWorkbenchUnavailable();
  const { workbenchMessage } = useWorkbenchLocalization();
  return computed(() => workbenchMessage(
    unavailable.value.includes('tasks') ? 'workbench.tasks.unavailable' : 'workbench.tasks.disabled',
  ));
}
