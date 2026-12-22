import { describe, expect, it } from 'vitest';
import { GenerationStreamError } from '@app/model-inference';
import { EDITOR_MESSAGE_FALLBACKS } from '../../../definitions/editorMessageCatalog';
import {
  describeReviewFailure,
  hasReviewAnnotationsForRun,
  ReviewWorkflowError,
} from './reviewRunPolicy';

const resolveEditorMessage = (key: keyof typeof EDITOR_MESSAGE_FALLBACKS): string =>
  EDITOR_MESSAGE_FALLBACKS[key];

describe('reviewRunPolicy', () => {
  it('只把带有本次 reviewRunId 的审阅评论算作本次新增，忽略旧审阅与手工评论', () => {
    expect(hasReviewAnnotationsForRun(null, 'run-1')).toBe(false);
    expect(hasReviewAnnotationsForRun([{ meta: { source: 'review', reviewRunId: 'run-1' } }], '')).toBe(false);
    expect(hasReviewAnnotationsForRun([
      { meta: { source: 'manual' } },
      { meta: { source: 'review' } },
      { meta: { source: 'review', reviewRunId: 'run-old' } },
    ], 'run-1')).toBe(false);
    expect(hasReviewAnnotationsForRun([
      { meta: { source: 'review', reviewRunId: 'run-old' } },
      { meta: { source: 'review', reviewRunId: 'run-1' } },
    ], 'run-1')).toBe(true);
  });

  it('将模型流失败与审阅前置失败投影为本地化原因，不泄露原始异常文字', () => {
    const saveError = new ReviewWorkflowError('save_before_review_failed', 'raw save sql error');
    expect(describeReviewFailure(saveError, resolveEditorMessage)).toBe(
      EDITOR_MESSAGE_FALLBACKS['editor.review.error.saveBeforeReviewFailed'],
    );
    expect(describeReviewFailure(saveError, resolveEditorMessage)).not.toContain('raw save sql error');

    const versionError = new ReviewWorkflowError('document_version_unavailable', 'raw version miss');
    expect(describeReviewFailure(versionError, resolveEditorMessage)).toBe(
      EDITOR_MESSAGE_FALLBACKS['editor.review.error.documentVersionUnavailable'],
    );

    const networkError = new GenerationStreamError('TypeError: terminated', 'transport_error');
    expect(describeReviewFailure(networkError, resolveEditorMessage)).toContain('连接中断');
    expect(describeReviewFailure(networkError, resolveEditorMessage)).not.toContain('terminated');

    const authError = new GenerationStreamError('401 bad key', 'run_error', 'llm.provider_http_401');
    expect(describeReviewFailure(authError, resolveEditorMessage)).toContain('拒绝访问');
    expect(describeReviewFailure(authError, resolveEditorMessage)).not.toContain('bad key');

    const quotaError = new GenerationStreamError('insufficient_quota', 'run_error', 'llm.provider_quota_exhausted');
    expect(describeReviewFailure(quotaError, resolveEditorMessage)).toContain('额度不足');

    const unknownError = new Error('internal stack detail');
    expect(describeReviewFailure(unknownError, resolveEditorMessage)).toBe(
      EDITOR_MESSAGE_FALLBACKS['editor.review.processing.failed'],
    );
    expect(describeReviewFailure(unknownError, resolveEditorMessage)).not.toContain('internal stack detail');
  });
});
