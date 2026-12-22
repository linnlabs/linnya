import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TextGenerationFailure, type TextGenerationPort } from 'src/domains/model-inference';
import { parseImageWithAi } from './imageParser';

async function createPng(): Promise<Buffer> {
  return sharp({ create: { width: 2, height: 2, channels: 4, background: '#f00' } })
    .png()
    .toBuffer();
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('图片视觉识别重试策略', () => {
  it('密钥无效时只请求一次并保留原始失败原因', async () => {
    const png = await createPng();
    const authError = new TextGenerationFailure(
      'provider',
      'provider_http_401',
      false,
      'unauthorized'
    );
    const firstCall = deferred();
    const generate = vi.fn<TextGenerationPort['generate']>(() => {
      firstCall.resolve();
      return Promise.reject(authError);
    });
    vi.useFakeTimers();

    const outcome = parseImageWithAi(png, 'doc-auth', { generate }, 'vision-model').then(
      blocks => ({ ok: true as const, blocks }),
      (error: unknown) => ({ ok: false as const, error })
    );
    await firstCall.promise;
    await vi.advanceTimersByTimeAsync(20_000);

    const settled = await outcome;
    expect(settled.ok).toBe(false);
    if (settled.ok) throw new Error('expected failure');
    expect(settled.error).toBe(authError);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('供应商限流两次后按退避等待并成功', async () => {
    const png = await createPng();
    const rateLimitError = new TextGenerationFailure(
      'provider',
      'provider_http_429',
      true,
      'too many requests'
    );
    const firstCall = deferred();
    const secondCall = deferred();
    let calls = 0;
    const generate = vi.fn<TextGenerationPort['generate']>(async () => {
      calls += 1;
      if (calls === 1) {
        firstCall.resolve();
        throw rateLimitError;
      }
      if (calls === 2) {
        secondCall.resolve();
        throw rateLimitError;
      }
      return { text: '恢复后的图片描述', reasoning: '', finishReason: 'stop' };
    });
    vi.useFakeTimers();

    const parsePromise = parseImageWithAi(png, 'doc-rate-limit', { generate }, 'vision-model');
    const outcome = parsePromise.then(
      blocks => ({ ok: true as const, blocks }),
      (error: unknown) => ({ ok: false as const, error })
    );
    await firstCall.promise;
    await vi.advanceTimersByTimeAsync(1_000);
    await secondCall.promise;
    await vi.advanceTimersByTimeAsync(2_000);

    const settled = await outcome;
    expect(settled.ok).toBe(true);
    if (!settled.ok) throw new Error('expected success');
    expect(settled.blocks[0]?.text).toBe('恢复后的图片描述');
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it('可重试错误耗尽后保持五次请求并保留最后一次失败作为原因', async () => {
    const png = await createPng();
    const rateLimitError = new TextGenerationFailure(
      'provider',
      'provider_http_429',
      true,
      'too many requests'
    );
    const firstCall = deferred();
    const generate = vi.fn<TextGenerationPort['generate']>(() => {
      firstCall.resolve();
      return Promise.reject(rateLimitError);
    });
    vi.useFakeTimers();

    const outcome = parseImageWithAi(png, 'doc-exhausted', { generate }, 'vision-model').then(
      blocks => ({ ok: true as const, blocks }),
      (error: unknown) => ({ ok: false as const, error })
    );
    await firstCall.promise;
    await vi.advanceTimersByTimeAsync(15_000);

    const settled = await outcome;
    expect(settled.ok).toBe(false);
    if (settled.ok) throw new Error('expected failure');
    expect(settled.error).toMatchObject({
      message: expect.stringContaining('too many requests'),
      cause: rateLimitError,
    });
    expect(generate).toHaveBeenCalledTimes(5);
  });
});
