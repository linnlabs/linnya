import { isRecord } from '@linnya/foundation';
import {
  describeGenerationStreamFailure,
  GenerationStreamError,
} from '@app/model-inference';
import type { EditorMessageResolver } from '../../../definitions/editorMessages';

export type ReviewWorkflowErrorCode =
  | 'save_before_review_failed'
  | 'document_version_unavailable';

/** 审阅流程在模型调用之外的前置或同步校验失败，用稳定错误码投影本地化文案。 */
export class ReviewWorkflowError extends Error {
  readonly code: ReviewWorkflowErrorCode;

  constructor(code: ReviewWorkflowErrorCode, message: string) {
    super(message);
    this.name = 'ReviewWorkflowError';
    this.code = code;
  }
}

/** 判断正文里的批注是否包含本次审阅运行写入的新评论（按 reviewRunId 区分，不把历史评论算进去）。 */
export function hasReviewAnnotationsForRun(annotations: unknown, reviewRunId: string): boolean {
  if (!reviewRunId || !Array.isArray(annotations)) return false;
  return annotations.some((annotation) => (
    isRecord(annotation)
    && isRecord(annotation.meta)
    && annotation.meta.source === 'review'
    && annotation.meta.reviewRunId === reviewRunId
  ));
}

/**
 * 将审阅失败投影为用户可读的本地化原因，不暴露底层异常或供应商原文。
 *
 * 模型与流传输失败复用 @app/model-inference 的公共投影；文档保存/版本读取失败走 editor 文案表。
 */
export function describeReviewFailure(
  error: unknown,
  resolveEditorMessage: EditorMessageResolver,
): string {
  if (error instanceof ReviewWorkflowError) {
    if (error.code === 'save_before_review_failed') {
      return resolveEditorMessage('editor.review.error.saveBeforeReviewFailed');
    }
    return resolveEditorMessage('editor.review.error.documentVersionUnavailable');
  }

  if (error instanceof GenerationStreamError) {
    return describeGenerationStreamFailure(error);
  }

  return resolveEditorMessage('editor.review.processing.failed');
}
