/**
 * 来件登记特性的独立公开入口。
 * 与既有 `domains/inbox/index.ts` 解耦，供页面装配层按需导入，不跨越引用特性内部文件。
 */
export {
  InboxRegistrationSection,
  ensureInboxRegistrationLocalizationRegistered,
  inboxRegistrationClient,
  useInboxRegistrationController,
  type InboxRegistrationClient,
  type InboxRegistrationControllerOptions,
  type InboxRegistrationProjectOption,
} from './features/registration';
