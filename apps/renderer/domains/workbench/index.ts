import { defineAsyncComponent } from 'vue';

// 整页视图按需加载；侧栏角标只读 store，不带上页面。
export const WorkbenchView = defineAsyncComponent(() => import('./ui/OverviewView.vue'));
export const ProgressDocumentDialog = defineAsyncComponent(() => import('./ui/ProgressDocumentDialog.vue'));
export const WorkbenchBatchDialog = defineAsyncComponent(() => import('./ui/WorkbenchBatchDialog.vue'));
export { useWorkbenchBatchStore } from './store/workbenchBatchStore';
export { submitWorkbenchBatch } from './orchestration/workbenchBatch';
export { useWorkbenchStore } from './store/workbenchStore';
export { useOverviewDisplayStore } from './store/overviewDisplayStore';
export { useWorkbenchViewStore } from './store/workbenchViewStore';
export { useWorkbenchLocalization } from './ui/useWorkbenchLocalization';
export {
  WORKBENCH_PRESENTATION_KEY,
  type WorkbenchPresentation,
  type WorkbenchTarget,
} from './definitions/workbenchPresentation';
export type {
  OverviewIncomingEntry,
  OverviewIncomingFeed,
  OverviewIncomingStatus,
  OverviewNeedItem,
  OverviewNeedTypeFilter,
} from './definitions/overviewProjection';
export type { WorkbenchEntryRequest } from './definitions/workbenchState';
export { buildIncomingRowKey } from './functions/overviewProjection';
export { hideSeenNotices } from './functions/workbenchProjects';
export {
  answerWorkbenchQuestion,
  clearProgressDocument,
  clearProjectStatus,
  isWorkbenchConflictError,
  readWorkbenchQuestion,
  reviewWorkbenchTask,
  setProgressDocument,
  setProjectStatus,
  WorkbenchHttpError,
} from './adapters/workbenchClient';
export { readTaskImpact } from './orchestration/readTaskImpact';
export { findInactiveTasks, requiredPluginText, type InactiveTasks, type TaskImpact } from './functions/taskAvailability';
export { refreshWorkbench } from './orchestration/refreshWorkbench';
export { refreshWorkbenchIfViewed, startWorkbenchLifecycle, watchWorkbench } from './orchestration/startWorkbenchLifecycle';
