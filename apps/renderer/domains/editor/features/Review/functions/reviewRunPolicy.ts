import { isRecord } from '@linnya/foundation';
import {
  describeGenerationStreamFailure,
  GenerationStreamError,
} from '@app/model-inference';
import type { EditorMessageResolver } from '../../../definitions/editorMessages';
import type { ReviewState } from '../definitions/reviewState';

export type ReviewWorkflowErrorCode =
  | 'save_before_review_failed'
  | 'document_version_unavailable'
  | 'post_chunk_version_unavailable';

/** 审阅流程在模型调用之外的前置或同步校验失败，用稳定错误码投影本地化文案。 */
export class ReviewWorkflowError extends Error {
  readonly code: ReviewWorkflowErrorCode;

  constructor(code: ReviewWorkflowErrorCode, message: string) {
    super(message);
    this.name = 'ReviewWorkflowError';
    this.code = code;
  }
}

export function isReviewAnnotationLike(annotation: unknown): boolean {
  if (!isRecord(annotation)) return false;
  const meta = annotation.meta;
  return isRecord(meta) && meta.source === 'review';
}

export function hasReviewAnnotations(annotations: unknown): boolean {
  return Array.isArray(annotations) && annotations.some(isReviewAnnotationLike);
}

export function isReviewAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * 审阅中止或失败后应停留的界面视图：
 * - 已有落库的审阅批注时进入结果页，方便用户查看已产出的批注；
 * - 没有任何审阅批注时回到设置页，不进入结果页展示“暂无待处理建议”的误导空状态。
 */
export function resolveReviewPostTerminationStatus(input: {
  readonly outcome: 'cancelled' | 'failed';
  readonly hasReviewAnnotations: boolean;
}): Extract<ReviewState['status'], 'idle' | 'results'> {
  return input.hasReviewAnnotations ? 'results' : 'idle';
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
