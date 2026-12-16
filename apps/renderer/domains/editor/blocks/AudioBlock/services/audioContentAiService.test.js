// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptKeys } from '@app/schemas';

const mocks = vi.hoisted(() => ({
  streamOneShot: vi.fn(),
}));

vi.mock('@app/model-inference', () => ({
  streamOneShot: mocks.streamOneShot,
}));

import {
  generateAudioSummary,
  generateAudioSummaryFullText,
  translateTranscript,
} from './audioContentAiService.js';

describe('audioContentAiService', () => {
  beforeEach(() => {
    mocks.streamOneShot.mockReset();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('整体翻译传递结构化字段（含词表、不拼 XML 标签），遇到撤回后以最终 result.text 解析译文', async () => {
    mocks.streamOneShot.mockImplementation(async (_purpose, _input, options) => {
      options?.onDelta?.('00:00:00 Wrong');
      options?.onReset?.();
      options?.onDelta?.('00:00:00 Hello Linnya\n00:00:05 Good morning');
      return '00:00:00 Hello Linnya\n00:00:05 Good morning';
    });

    const receivedChunks = [];
    const onTextReset = vi.fn();
    const onStreamEnd = vi.fn();
    const controller = new AbortController();

    const result = await translateTranscript(
      {
        segments: [
          { timestamp: '00:00:00', text: '你好灵芽' },
          { timestamp: '00:00:05', text: '早上好' },
        ],
      },
      'English',
      {
        onTextChunk: chunk => receivedChunks.push(chunk),
        onTextReset,
        onStreamEnd,
      },
      controller.signal,
      { 灵芽: 'Linnya' },
    );

    expect(mocks.streamOneShot).toHaveBeenCalledTimes(1);
    const [purpose, input, options] = mocks.streamOneShot.mock.calls[0] ?? [];
    expect(purpose).toBe(PromptKeys.TRANSLATION);
    expect(input).toEqual({
      text: '00:00:00 你好灵芽\n00:00:05 早上好',
      targetLanguage: 'English',
      glossary: { 灵芽: 'Linnya' },
    });
    expect(String(input.text)).not.toContain('<text_to_translate>');
    expect(options?.signal).toBe(controller.signal);

    expect(onTextReset).toHaveBeenCalledTimes(1);
    expect(receivedChunks).toEqual(['00:00:00 Wrong', '00:00:00 Hello Linnya\n00:00:05 Good morning']);
    expect(result).toEqual([
      { timestamp: '00:00:00', text: '你好灵芽', translation: 'Hello Linnya' },
      { timestamp: '00:00:05', text: '早上好', translation: 'Good morning' },
    ]);
    expect(onStreamEnd).toHaveBeenCalledWith(result);
  });

  it('分批翻译时每批传结构化数据，第二批重试撤回只作废本批且不影响第一批结果', async () => {
    // 构造超过 3000 字符的转录，触发分批翻译（每批上限 2000 字符，带 1 段上下文）
    const longA = '第一段内容'.repeat(350);
    const longB = '第二段内容'.repeat(350);
    const segments = [
      { timestamp: '00:00:00', text: longA },
      { timestamp: '00:01:00', text: longB },
    ];

    let batchCall = 0;
    mocks.streamOneShot.mockImplementation(async (_purpose, _input, options) => {
      batchCall += 1;
      if (batchCall === 1) {
        options?.onDelta?.('00:00:00 First translated');
        return '00:00:00 First translated';
      }
      // 第二批先发错误片段再撤回，最后返回整理后的正确译文
      options?.onDelta?.('00:01:00 Stale attempt');
      options?.onReset?.();
      options?.onDelta?.('00:00:00 First translated\n00:01:00 Second translated');
      return '00:00:00 First translated\n00:01:00 Second translated';
    });

    const onTextReset = vi.fn();
    const batchProgress = [];
    const onStreamEnd = vi.fn();

    const result = await translateTranscript(
      { segments },
      'English',
      {
        onTextReset,
        onBatchProgress: (current, total) => batchProgress.push([current, total]),
        onStreamEnd,
      },
      null,
      {},
    );

    expect(mocks.streamOneShot).toHaveBeenCalledTimes(2);
    expect(batchProgress).toEqual([[1, 2], [2, 2]]);
    // 第二批的 reset 不往外转发，避免外层误清空已完成的批次。
    expect(onTextReset).not.toHaveBeenCalled();
    // 空词表省略 glossary 字段，且不拼 XML 标签
    for (const [purpose, input] of mocks.streamOneShot.mock.calls) {
      expect(purpose).toBe(PromptKeys.TRANSLATION);
      expect(input).not.toHaveProperty('glossary');
      expect(input.text).not.toContain('<text_to_translate>');
    }
    expect(result).toEqual([
      { timestamp: '00:00:00', text: longA, translation: 'First translated' },
      { timestamp: '00:01:00', text: longB, translation: 'Second translated' },
    ]);
    expect(onStreamEnd).toHaveBeenCalledWith(result);
  });

  it('音频纪要传递 transcript 与纯文本 userNotes（保留时间戳、不拼 XML 标签），并返回最终整理结果', async () => {
    mocks.streamOneShot.mockImplementation(async (_purpose, _input, options) => {
      options?.onDelta?.('草稿');
      options?.onReset?.();
      options?.onDelta?.('# 会议纪要\n- 完成迁移');
      return '# 会议纪要\n- 完成迁移';
    });

    const onTextReset = vi.fn();
    const onStreamEnd = vi.fn();
    const controller = new AbortController();

    const summary = await generateAudioSummary(
      {
        segments: [
          { timestamp: '00:00:00', text: '今天复盘一次性调用迁移' },
          { timestamp: '00:00:10', text: '确认周三上线' },
        ],
        metadata: { duration: 15 },
      },
      { onTextReset, onStreamEnd },
      controller.signal,
      '<p>关注 <span class="timestamp-tag">00:00:10</span> 上线时间</p>',
    );

    expect(mocks.streamOneShot).toHaveBeenCalledTimes(1);
    const [purpose, input, options] = mocks.streamOneShot.mock.calls[0] ?? [];
    expect(purpose).toBe(PromptKeys.AUDIO_SUMMARY);
    expect(input).toEqual({
      transcript: '00:00:00 今天复盘一次性调用迁移\n00:00:10 确认周三上线',
      userNotes: '关注 [00:00:10] 上线时间',
    });
    expect(input.transcript).not.toContain('<audio_transcript>');
    expect(options?.signal).toBe(controller.signal);

    expect(onTextReset).toHaveBeenCalledTimes(1);
    expect(summary).toBe('# 会议纪要\n- 完成迁移');
    expect(onStreamEnd).toHaveBeenCalledWith('# 会议纪要\n- 完成迁移');
  });

  it('无用户笔记时省略 userNotes；用户取消时不回调 onError，普通失败时回调 onError 并抛出', async () => {
    mocks.streamOneShot.mockResolvedValueOnce('纯纪要');
    await expect(
      generateAudioSummaryFullText({
        segments: [{ timestamp: '00:00:00', text: '内容' }],
      }),
    ).resolves.toBe('纯纪要');
    expect(mocks.streamOneShot.mock.calls[0]?.[1]).toEqual({
      transcript: '00:00:00 内容',
    });

    const abortError = new DOMException('Request aborted by user', 'AbortError');
    mocks.streamOneShot.mockRejectedValueOnce(abortError);
    const onError = vi.fn();
    await expect(
      generateAudioSummary(
        { segments: [{ timestamp: '00:00:00', text: '内容' }] },
        { onError },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(onError).not.toHaveBeenCalled();

    const networkError = new Error('backend unreachable');
    mocks.streamOneShot.mockRejectedValueOnce(networkError);
    await expect(
      generateAudioSummary(
        { segments: [{ timestamp: '00:00:00', text: '内容' }] },
        { onError },
      ),
    ).rejects.toThrow('backend unreachable');
    expect(onError).toHaveBeenCalledExactlyOnceWith(networkError);
  });
});
