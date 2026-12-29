import { defineAsyncComponent } from 'vue';

// 详情与项目设置弹窗按需异步加载，常驻应用壳仅引入轻量订阅与状态存储。
export const InboxItemDetail = defineAsyncComponent(() => import('./ui/InboxItemDetail.vue'));
export const ProjectInboxSettingsModal = defineAsyncComponent(() => import('./ui/ProjectInboxSettingsModal.vue'));
export { inboxClient } from './adapters/inboxClient';
export { useInboxStore } from './store/inboxStore';
export { useInboxSettingsModalStore, type OpenInboxSettingsModalParams } from './store/inboxSettingsModalStore';
export { ensureInboxLocalizationRegistered } from './orchestration/ensureInboxLocalizationRegistered';
export { startInboxLifecycle, type StartInboxLifecycleOptions } from './orchestration/startInboxLifecycle';
export { useInboxOverviewFeed, type UseInboxOverviewFeedOptions } from './orchestration/useInboxOverviewFeed';
export { formatInboxNotice } from './functions/inboxPresentation';
export { isSafeExternalHttpUrl, normalizeSafeExternalHttpUrl } from './functions/inboxUrl';
export { useInboxLocalization } from './ui/useInboxLocalization';
export { INBOX_MESSAGE_FALLBACKS } from './definitions/inboxMessageCatalog';
export type { InboxMessageKey, InboxMessageResolver } from './definitions/inboxMessages';
export type {
  InboxConfigureRequest,
  InboxConversationOption,
  InboxListRequest,
  InboxOverviewProject,
  InboxSettings,
  InboxStatusFilter,
  InboxUpdateAction,
  InboxUpdateRequest,
} from './definitions/inbox';
