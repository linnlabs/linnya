export type { ConversationCitationProjectionWorkspace } from './definitions/conversationCitationPresentation';
export {
  createConversationCitationProjectionWorkspace,
  findCitationInMessages,
  projectConversationCitationRegistration,
  projectMessageCitationDependencies,
} from './functions/conversationCitationProjection';
export {
  collectAnswerMarkdownCitationHydration,
  projectConversationCitationToHydrationData,
  type AnswerMarkdownCitationSource,
  type CollectAnswerMarkdownCitationHydrationParams,
  type CollectAnswerMarkdownCitationHydrationResult,
  type ConversationCitationHydrationStats,
} from './functions/projectConversationCitationsToMarkdownHydration';
