export type { ConversationCitationProjectionWorkspace } from './definitions/conversationCitationPresentation';
export {
  createConversationCitationProjectionWorkspace,
  findCitationInMessages,
  projectConversationCitationRegistration,
  projectMessageCitationDependencies,
} from './functions/conversationCitationProjection';
export {
  projectConversationCitationsToEditorHtml,
  type ConversationCitationEditorProjectionStats,
} from './functions/projectConversationCitationsToEditorHtml';
export {
  collectAnswerMarkdownCitationHydration,
  projectConversationCitationToHydrationData,
  type AnswerMarkdownCitationSource,
  type CollectAnswerMarkdownCitationHydrationParams,
  type CollectAnswerMarkdownCitationHydrationResult,
} from './functions/projectConversationCitationsToMarkdownHydration';
