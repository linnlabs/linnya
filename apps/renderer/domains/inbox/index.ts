import { defineAsyncComponent } from 'vue';

// 弹层按首次打开延迟加载，侧栏角标与后台计数刷新只读 store 与轻量编排，不拉入弹层界面与样式。
export const InboxOverview = defineAsyncComponent(() => import('./ui/InboxOverview.vue'));
export { useInboxPendingTotal } from './orchestration/useInboxPendingTotal';
export const ProjectInboxModal = defineAsyncComponent(() => import('./ui/ProjectInboxModal.vue'));
export { inboxClient } from './adapters/inboxClient';
export { useInboxStore } from './store/inboxStore';
export { useInboxModalStore, type OpenProjectInboxModalParams } from './store/inboxModalStore';
export { ensureInboxLocalizationRegistered } from './orchestration/ensureInboxLocalizationRegistered';
export { refreshProjectInboxCount } from './orchestration/refreshProjectInboxCount';
export { startInboxLifecycle, type StartInboxLifecycleOptions } from './orchestration/startInboxLifecycle';
export { formatInboxNotice } from './functions/inboxPresentation';
export { isSafeExternalHttpUrl, normalizeSafeExternalHttpUrl } from './functions/inboxUrl';
export { useInboxLocalization } from './ui/useInboxLocalization';
export { INBOX_MESSAGE_FALLBACKS } from './definitions/inboxMessageCatalog';
export type { InboxMessageKey, InboxMessageResolver } from './definitions/inboxMessages';
export type {
  InboxConfigureRequest,
  InboxConversationOption,
  InboxListRequest,
  InboxProjectCounts,
  InboxSettings,
  InboxStatusFilter,
  InboxUpdateAction,
  InboxUpdateRequest,
} from './definitions/inbox';
