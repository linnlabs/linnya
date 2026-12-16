import { describe, expect, it } from 'vitest';
import { PromptKeys, type OneShotFailureKind } from '@app/schemas';
import { OneShotGenerationError } from '../definitions/oneShotGeneration';
import { describeOneShotFailure } from './describeOneShotFailure';

const describeFailure = (kind: OneShotFailureKind, code: string): string =>
  describeOneShotFailure(new OneShotGenerationError('raw upstream text', {
    kind, code, purpose: PromptKeys.WRITING,
  }));

describe('describeOneShotFailure', () => {
  it.each([
    ['provider', 'provider_quota_exhausted', '额度不足'],
    ['provider', 'provider_http_429', '额度不足或请求过于频繁'],
    ['provider', 'provider_stream_rate_limited', '请求过于频繁'],
    ['provider', 'provider_http_401', '拒绝访问'],
    ['transport', 'provider_stream_error', '检查网络'],
    ['model_unavailable', 'inference_model_not_found', '模型不可用'],
    ['content_filter', 'content_filter', '已过滤'],
    // 本机服务返回 500 不是断网
    ['transport', 'http_500', '稍后重试'],
  ] as const)('%s/%s 给出对应原因，不带上游原文', (kind, code, expected) => {
    const text = describeFailure(kind, code);
    expect(text).toContain(expected);
    expect(text).not.toContain('raw upstream text');
  });
});
