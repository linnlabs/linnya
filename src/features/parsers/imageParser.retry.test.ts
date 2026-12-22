import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TextGenerationFailure, type TextGenerationPort, type TextGenerationResult } from 'src/domains/model-inference';

const wait = vi.hoisted(() => vi.fn(async (_delayMs: number) => undefined));
vi.mock('node:timers/promises', () => ({ setTimeout: wait }));

import { parseImageWithAi } from './imageParser';

const RATE_LIMITED = new TextGenerationFailure('provider', 'provider_http_429', true, 'too many requests');
const answer = (text: string): TextGenerationResult => ({ text, reasoning: '', finishReason: 'stop' });
const waits = () => wait.mock.calls.map(([delayMs]) => delayMs);

async function recognize(generate: TextGenerationPort['generate']) {
  const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: '#f00' } }).png().toBuffer();
  return parseImageWithAi(png, 'doc-image', { generate }, 'vision-model');
}

describe('图片识别失败后重试不重试', () => {
  beforeEach(() => wait.mockClear());

  it('密钥无效再试也没用：只请求一次，不等待，原因原样交出去', async () => {
    const unauthorized = new TextGenerationFailure('provider', 'provider_http_401', false, 'unauthorized');
    const generate = vi.fn<TextGenerationPort['generate']>().mockRejectedValue(unauthorized);
    await expect(recognize(generate)).rejects.toBe(unauthorized);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(waits()).toEqual([]);
  });

  it('限流和空内容都按间隔再试，成功了就用那一次的结果', async () => {
    const generate = vi.fn<TextGenerationPort['generate']>()
      .mockRejectedValueOnce(RATE_LIMITED)
      .mockResolvedValueOnce(answer('  '))
      .mockResolvedValue(answer('恢复后的图片描述'));
    const [block] = await recognize(generate);
    expect(block?.text).toBe('恢复后的图片描述');
    expect(waits()).toEqual([1_000, 2_000]);
  });

  it('一直限流时试满五次，交出去的仍是供应商给的原因', async () => {
    const generate = vi.fn<TextGenerationPort['generate']>().mockRejectedValue(RATE_LIMITED);
    await expect(recognize(generate)).rejects.toBe(RATE_LIMITED);
    expect(generate).toHaveBeenCalledTimes(5);
    expect(waits()).toEqual([1_000, 2_000, 4_000, 8_000]);
  });
});
