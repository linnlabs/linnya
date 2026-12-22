import './styles/index.css';

export type {
  DocumentCommentActionResult,
  DocumentCommentsController,
} from './definitions/documentCommentsController';

export type {
  CommentActionMenuKind,
  CommentAuthorNameResolver,
  CommentComposerMode,
  CommentDeleteEvent,
  CommentDisplayMode,
  CommentEditSubmitEvent,
  CommentFailureCode,
  CommentListTab,
  CommentOpenConversationEvent,
  CommentReplySubmitEvent,
  CommentSetResolvedEvent,
  CommentSubmitFeedback,
  CommentThreadSurface,
} from './definitions/commentUi';
export { COMMENT_AUTHOR_NAME_KEY } from './definitions/commentUi';

export type {
  CommentAgentChoice,
  CommentAgentDirectory,
  CommentAgentRunState,
  CommentAgentRunStates,
} from './definitions/commentAgents';
export { COMMENT_AGENT_DIRECTORY_KEY } from './definitions/commentAgents';

export { readDocumentCommentAgentRuns, registerDocumentComments, useDocumentComments } from './registry/openDocumentComments';
export { documentCommentsIpc } from './infrastructure/documentCommentsIpc';
export { useCommentDraftStore } from './store/commentDraftStore';
export { useCommentsViewStore } from './store/commentsViewStore';
export { handOverMentionedComment } from './orchestration/handOverMentionedComment';
export { useCommentThreadActions } from './orchestration/useCommentThreadActions';

export { COMMENT_GROUP_FOLD_LIMIT, commentFailureMessageKey } from './functions/commentPresentation';
export { useCommentsMessages, type CommentMessageKey } from './locales/commentMessages';

export { default as CommentComposer } from './ui/CommentComposer.vue';
export { default as CommentList } from './ui/CommentList.vue';
export { default as CommentThread } from './ui/CommentThread.vue';
export { default as CommentThreadGroup } from './ui/CommentThreadGroup.vue';
