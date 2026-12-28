import { defineAsyncComponent } from 'vue';

// 来件登记区块按需加载，仅在打开定时任务 / 项目自动化页时装配，不拉入应用首屏。
export const InboxRegistrationTrace = defineAsyncComponent(() => import('./ui/InboxRegistrationTrace.vue'));
export const InboxRegistrationSection = defineAsyncComponent(
  () => import('./ui/InboxRegistrationSection.vue'),
);

export type { InboxRegistrationProjectOption } from './definitions/inboxRegistration';
