import type { DocumentCommentFailureCode } from '@app/schemas';

/** 可以告诉调用方原因的失败；其他异常一律记日志并返回 `comment_failed`。 */
export class DocumentCommentError extends Error {
  constructor(
    readonly code: Exclude<DocumentCommentFailureCode, 'comment_failed'>,
    message?: string,
  ) {
    super(message ?? `Document comment: ${code}`);
    this.name = 'DocumentCommentError';
  }
}
