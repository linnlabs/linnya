import { describe, expect, it } from 'vitest';
import { parseQwenAsrResponse } from './parseQwenAsrResponse';

describe('parseQwenAsrResponse', () => {
  it('projects the documented non-streaming response into the transcription contract', () => {
    expect(parseQwenAsrResponse({
      output: {
        choices: [{
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: [{ text: '欢迎使用 Linnya。' }],
            annotations: [{ type: 'audio_info', language: 'zh', emotion: 'neutral' }],
          },
        }],
      },
      usage: { seconds: 1 },
      request_id: 'fixture-request',
    })).toEqual({
      text: '欢迎使用 Linnya。',
      language: 'zh',
    });
  });

  it('rejects an unknown response shape instead of guessing a legacy field', () => {
    expect(() => parseQwenAsrResponse({ output: { text: 'legacy' } })).toThrow();
    // OpenAI 兼容接口的结构，本 adapter 不调用那个接口。
    expect(() => parseQwenAsrResponse({ choices: [{ message: { content: '纯文本' } }] })).toThrow();
  });
});
