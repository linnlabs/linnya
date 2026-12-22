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
  CommentEditSubmitEvent,
  CommentFailureCode,
  CommentListTab,
  CommentOpenConversationEvent,
  CommentReplySubmitEvent,
  CommentSetResolvedEvent,
  CommentSubmitFeedback,
  CommentThreadGroupView,
  CommentThreadSurface,
  PartitionedCommentThreads,
} from './definitions/commentUi';

export {
  canDeleteComment,
  canEditComment,
  canReplyToThread,
  canResolveThread,
  DEFAULT_UI_COMMENT_ACTOR,
  isSameCommentAuthor,
  listCommentMenuActions,
} from './functions/commentPermissions';

export {
  COMMENT_GROUP_FOLD_LIMIT,
  commentFailureMessageKey,
  formatCommentAuthorName,
  getCommentConversationId,
  getLastCommentReply,
  isAgentCommentAuthor,
  isAgentRepliedThread,
  listAgentRepliedThreadIds,
  orderCommentThreadsForList,
  partitionCommentThreads,
  resolveCommentTargetText,
  resolveVisibleGroupThreads,
  stripMarkdownToPlainText,
} from './functions/commentPresentation';

export { useCommentsMessages, type CommentMessageKey } from './locales/commentMessages';

export { default as CommentComposer } from './ui/CommentComposer.vue';
export { default as CommentList } from './ui/CommentList.vue';
export { default as CommentThread } from './ui/CommentThread.vue';
export { default as CommentThreadGroup } from './ui/CommentThreadGroup.vue';
