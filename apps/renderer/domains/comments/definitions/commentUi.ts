import type { DocumentCommentAuthor, DocumentCommentFailureCode, DocumentCommentThread } from '@app/schemas';
import type { DocumentCommentActionResult } from './documentCommentsController';

/**
 * 解析非用户作者（Agent 与外部调用方）的显示名。
 * 返回空值时组件回退到评论里保存的历史名字（外部调用方未报名字时回退为 “Linnya CLI”）。
 */
export type CommentAuthorNameResolver = (
  author: Exclude<DocumentCommentAuthor, { kind: 'user' }>,
) => string | null | undefined;

/** 评论列表的页签：未解决 / 已解决。 */
export type CommentListTab = 'unresolved' | 'resolved';

/** 输入框模式：新建评论、回复评论、原位修改评论。 */
export type CommentComposerMode = 'new' | 'reply' | 'edit';

/** 单条讨论卡片的呈现表面：独立卡片或嵌入列表 / 分组内。 */
export type CommentThreadSurface = 'card' | 'inline';

/** 提交回复或修改后的结果回执，供组件决定保留草稿显示错误还是清空退出。 */
export type CommentSubmitFeedback =
  | DocumentCommentActionResult
  | { readonly ok: false; readonly error: string };

export interface CommentReplySubmitEvent {
  readonly threadId: string;
  readonly body: string;
  readonly done: (result: CommentSubmitFeedback) => void;
}

export interface CommentEditSubmitEvent {
  readonly threadId: string;
  readonly commentId: string;
  readonly body: string;
  readonly done: (result: CommentSubmitFeedback) => void;
}

export interface CommentDeleteEvent {
  readonly threadId: string;
  readonly commentId: string;
}

export interface CommentSetResolvedEvent {
  readonly threadId: string;
  readonly resolved: boolean;
}

export interface CommentOpenConversationEvent {
  readonly conversationId: string;
  readonly commentId: string;
  readonly threadId: string;
}

export interface CommentThreadGroupView {
  readonly visible: readonly DocumentCommentThread[];
  readonly hiddenCount: number;
  readonly isExpanded: boolean;
}

export interface PartitionedCommentThreads {
  readonly unresolved: readonly DocumentCommentThread[];
  readonly resolved: readonly DocumentCommentThread[];
}

export type CommentActionMenuKind = 'edit' | 'delete';

export type CommentFailureCode = DocumentCommentFailureCode;
