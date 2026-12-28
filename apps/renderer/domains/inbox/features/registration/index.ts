import { defineAsyncComponent } from 'vue';

// 来件登记区块按需加载，仅在打开定时任务 / 项目自动化页时装配，不拉入应用首屏。
export const InboxRegistrationSection = defineAsyncComponent(
  () => import('./ui/InboxRegistrationSection.vue'),
);

export { ensureInboxRegistrationLocalizationRegistered } from './orchestration/ensureInboxRegistrationLocalizationRegistered';
export { useInboxRegistrationController, type InboxRegistrationControllerOptions } from './orchestration/useInboxRegistrationController';
export { inboxRegistrationClient, type InboxRegistrationClient } from './adapters/inboxRegistrationClient';
export {
  buildRuleSpecFromDraft,
  canPauseRegistrationRule,
  canPreviewRegistrationRule,
  doesSampleMatchRule,
  getAllowedWorkActions,
  isActiveRegistrationRule,
  isPreviewValidForEnable,
  isStateConflictErrorCode,
  mergeUniqueInboxSamples,
  mergeUniqueRegistrationWorks,
  upsertRegistrationRule,
  upsertRegistrationWork,
} from './functions/inboxRegistrationRules';
export {
  presentAutomationErrorCode,
  presentDataEntryResult,
  presentInboxFieldLabel,
  presentRuleState,
  presentWorkState,
  resolveProjectDisplayName,
  resolveRuleDisplayName,
} from './functions/inboxRegistrationPresentation';
export {
  INBOX_REGISTRATION_FIELDS,
  INBOX_REGISTRATION_MAX_ID_LENGTH,
  INBOX_REGISTRATION_MAX_MAPPINGS,
  INBOX_REGISTRATION_SAMPLE_PAGE_LIMIT,
  type InboxRegistrationActionOutcome,
  type InboxRegistrationDraftForm,
  type InboxRegistrationErrorCode,
  type InboxRegistrationMappingDraft,
  type InboxRegistrationPreviewSnapshot,
  type InboxRegistrationProjectOption,
  type InboxRegistrationTone,
  type InboxRegistrationWorkAction,
} from './definitions/inboxRegistration';
export {
  INBOX_REGISTRATION_MESSAGE_CATALOG,
  INBOX_REGISTRATION_MESSAGE_FALLBACKS,
  type InboxRegistrationMessageKey,
  type InboxRegistrationMessageResolver,
} from './definitions/inboxRegistrationMessageCatalog';
