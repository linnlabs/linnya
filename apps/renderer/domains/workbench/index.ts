import { defineAsyncComponent } from 'vue';

// 整页视图按需加载；侧栏角标只读 store，不带上页面。
export const WorkbenchView = defineAsyncComponent(() => import('./ui/WorkbenchView.vue'));
export const ProgressDocumentDialog = defineAsyncComponent(() => import('./ui/ProgressDocumentDialog.vue'));
export { useWorkbenchStore } from './store/workbenchStore';
export { useWorkbenchLocalization } from './ui/useWorkbenchLocalization';
export {
  WORKBENCH_PRESENTATION_KEY,
  type WorkbenchPresentation,
  type WorkbenchTarget,
} from './definitions/workbenchPresentation';
export { hideSeenNotices } from './functions/workbenchProjects';
export { clearProgressDocument, setProgressDocument } from './adapters/workbenchClient';
export { refreshWorkbench } from './orchestration/refreshWorkbench';
export { refreshWorkbenchIfViewed, startWorkbenchLifecycle, watchWorkbench } from './orchestration/startWorkbenchLifecycle';
