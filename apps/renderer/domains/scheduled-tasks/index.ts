import { defineAsyncComponent } from 'vue';

// 整页视图按需加载；侧栏角标、折叠行只读 store，不带上整套表单。
export const ScheduledTasksView = defineAsyncComponent(() => import('./ui/ScheduledTasksView.vue'));
export { useScheduledTasksStore } from './store/scheduledTasksStore';
export { startScheduledTasksLifecycle } from './orchestration/startScheduledTasksLifecycle';
export { refreshScheduledTasks } from './orchestration/refreshScheduledTasks';
export { ensureScheduledTasksRuntimeLocalizationRegistered } from './orchestration/ensureScheduledTasksRuntimeLocalizationRegistered';
export { useScheduledTaskRuntimeLocalization } from './ui/useScheduledTaskRuntimeLocalization';
export { startScheduledTasksAppLifecycle } from './orchestration/startScheduledTasksAppLifecycle';
export { scheduledTasksClient } from './adapters/scheduledTasksClient';
export { presentTaskState } from './functions/presentScheduledTask';
export type { ScheduledTaskMessageResolver, ScheduledTaskRuntimeMessageResolver } from './definitions/scheduledTaskMessages';
