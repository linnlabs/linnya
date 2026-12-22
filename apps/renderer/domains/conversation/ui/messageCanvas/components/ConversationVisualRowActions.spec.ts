// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONVERSATION_RENDER_SCOPE_KEY } from '../../../definitions/conversationRenderScope';
import type { SaveTurnAnswerAsDocumentResult } from '../../tools/knowledge/export/saveTurnAnswerAsDocument';

const { copy, save } = vi.hoisted(() => ({ copy: vi.fn(), save: vi.fn() }));

vi.mock('../../tools/knowledge/clipboard', () => ({
  copyAnswersToClipboard: copy,
  exportAnswersAsDocument: save,
  readAnswerCitationSources: () => [{ content: '正文', turnId: 'turn-1' }],
}));
vi.mock('../../useConversationLocalization', () => ({
  useConversationLocalization: () => ({
    conversationMessage: (key: string, params?: { count: number }) => (params ? `${key}:${params.count}` : key),
  }),
}));

import ConversationVisualRowActions from './ConversationVisualRowActions.vue';

const hydrationStats = { total: 0, hydrated: 0, missing: [] };
let app: App<Element> | null = null;

async function mountAndClick(button: 'save' | 'copy') {
  const mountPoint = document.createElement('div');
  document.body.appendChild(mountPoint);
  app = createApp(ConversationVisualRowActions, {
    answers: [{ id: 'answer-1', role: 'assistant', content: '正文', timestamp: 0 }],
    isStreaming: false,
    variant: 'turn',
  });
  app.provide(CONVERSATION_RENDER_SCOPE_KEY, Object.freeze({ conversationId: 'conversation-of-window' }));
  app.mount(mountPoint);
  const selector = button === 'copy' ? '.conversation-answer-copy-button' : '.turn-action-button';
  mountPoint.querySelector<HTMLButtonElement>(selector)?.click();
  await vi.advanceTimersByTimeAsync(0);
  await nextTick();
  return () => {
    const text = mountPoint.querySelector<HTMLElement>(`${selector} .action-text`);
    return {
      text: text?.hidden ? null : text?.textContent,
      kept: mountPoint.querySelector('.is-kept-visible') !== null,
    };
  };
}

async function clickSave(result: SaveTurnAnswerAsDocumentResult) {
  save.mockResolvedValue(result);
  return mountAndClick('save');
}

describe('回答操作的提示', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    app?.unmount();
    app = null;
    document.body.innerHTML = '';
    vi.useRealTimers();
    save.mockReset();
    copy.mockReset();
  });

  it('有图没带上时说明张数，指针离开回答也看得到，5 秒后收起', async () => {
    const read = await clickSave({ success: true, documentId: 'doc-1', hydrationStats, omittedImageCount: 2 });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'conversation-of-window' }));
    expect(read()).toEqual({ text: 'conversation.turn.saveStatus.savedWithOmittedImages:2', kept: true });
    await vi.advanceTimersByTimeAsync(4900);
    expect(read().kept).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(read()).toEqual({ text: null, kept: false });
  });

  it('图片全部带上时仍是原来的提示和显示时间', async () => {
    const read = await clickSave({ success: true, documentId: 'doc-1', hydrationStats });
    expect(read()).toEqual({ text: 'conversation.turn.saveStatus.saved', kept: false });
    await vi.advanceTimersByTimeAsync(2100);
    expect(read().text).toBeNull();
  });

  it('复制失败时就地说明，成功时仍是“已复制”', async () => {
    copy.mockResolvedValue({ success: false, wroteHtml: false, error: 'conversation.turn.export.copyFailed' });
    const readFailed = await mountAndClick('copy');
    expect(readFailed().text).toBe('conversation.turn.export.copyFailed');
    await vi.advanceTimersByTimeAsync(3100);
    expect(readFailed().text).toBeNull();
    app?.unmount();
    copy.mockResolvedValue({ success: true, wroteHtml: true });
    const readCopied = await mountAndClick('copy');
    expect(readCopied().text).toBe('conversation.turn.action.copied');
  });
});
