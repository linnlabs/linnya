import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/vue-3';
import { PromptKeys } from '@app/schemas';

const mocks = vi.hoisted(() => ({
  runOneShot: vi.fn(),
  getAutocompleteStructuredContext: vi.fn(),
}));

vi.mock('@app/model-inference', () => ({
  runOneShot: mocks.runOneShot,
}));

vi.mock('../config/contextConfig', () => ({
  getAutocompleteStructuredContext: mocks.getAutocompleteStructuredContext,
}));

import { AutocompleteAiService } from './AutocompleteAiService';

const fakeEditor = {} as Editor;

describe('AutocompleteAiService', () => {
  beforeEach(() => {
    mocks.runOneShot.mockReset();
    mocks.getAutocompleteStructuredContext.mockReset();
  });

  it('将上下文、长度提示、拒绝反馈、意图和行为摘要作为结构化数据交给 runOneShot', async () => {
    mocks.getAutocompleteStructuredContext.mockResolvedValue({
      context_before: '我们需要在周五前完成',
      context_after: '，并同步给团队。',
    });
    mocks.runOneShot.mockResolvedValue('接口迁移和回归测试');

    const controller = new AbortController();
    const result = await AutocompleteAiService.requestSuggestion(
      fakeEditor,
      {
        completionLengthHint: 'Output 2-3 sentences.',
        recentRejections: [
          { suggestionText: '旧建议', userContinuedWith: '接口' },
          { suggestionText: '另一条建议' },
        ],
        intentPrediction: {
          intent: 'continue_paragraph',
          confidence: 0.85,
          policy: {
            shouldTrigger: true,
            constraints: ['保持简洁'],
          },
        },
        behaviorSummary: {
          totalEvents: 15,
          totalInsertedChars: 60,
          totalDeletedChars: 5,
          recentDeletedChars: 2,
          hasLargeRecentDelete: false,
          typingSpeedCps: 4.2,
        },
      },
      controller.signal,
    );

    expect(result).toEqual({ generatedText: '接口迁移和回归测试' });
    expect(mocks.runOneShot).toHaveBeenCalledExactlyOnceWith(
      PromptKeys.AUTOCOMPLETE,
      {
        contextBefore: '我们需要在周五前完成',
        contextAfter: '，并同步给团队。',
        completionLengthHint: 'Output 2-3 sentences.',
        recentRejections: [
          { suggestionText: '旧建议', userContinuedWith: '接口' },
          { suggestionText: '另一条建议' },
        ],
        intent: {
          key: 'continue_paragraph',
          confidence: 0.85,
          constraints: ['保持简洁'],
        },
        behaviorSummary: {
          totalEvents: 15,
          totalInsertedChars: 60,
          totalDeletedChars: 5,
          recentDeletedChars: 2,
          hasLargeRecentDelete: false,
          typingSpeedCps: 4.2,
        },
      },
      { signal: controller.signal },
    );
  });

  it('无拒绝记录、意图和行为摘要时省略可选字段，空上下文归一化为空字符串', async () => {
    mocks.getAutocompleteStructuredContext.mockResolvedValue({
      context_before: null,
      context_after: null,
    });
    mocks.runOneShot.mockResolvedValue('');

    const controller = new AbortController();
    const result = await AutocompleteAiService.requestSuggestion(
      fakeEditor,
      {
        completionLengthHint: 'Output exactly 1 short sentence.',
        recentRejections: [],
      },
      controller.signal,
    );

    expect(result).toEqual({ generatedText: '' });
    expect(mocks.runOneShot).toHaveBeenCalledExactlyOnceWith(
      PromptKeys.AUTOCOMPLETE,
      {
        contextBefore: '',
        contextAfter: '',
        completionLengthHint: 'Output exactly 1 short sentence.',
      },
      { signal: controller.signal },
    );
  });
});
