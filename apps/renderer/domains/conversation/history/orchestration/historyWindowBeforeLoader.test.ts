import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { loadHistoryWindowBefore } from './historyWindowBeforeLoader';
import type { LoadBeforeResult } from '../../message-window/orchestration/messageWindowLoader';
import { useMessageWindowStore } from '../../message-window/store/messageWindowStore';
import { WINDOW_MAX_ROWS } from '../../message-window/definitions/messageWindow';
import type { UiMessagesWindowReadyDto } from '../../message-window/definitions/uiMessagesDto';
import { mapUiMessagesWindowDtoToRows } from '../../message-window/functions/mapUiMessageDto';
import { createMessageWindowSnapshot } from '../../message-window/functions/windowSnapshot';
import { ConversationUiMessageSchema } from '@app/schemas';

describe('loadHistoryWindowBefore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('skips repeated triggers once the first request has moved the window into loading state', async () => {
    const store = useMessageWindowStore();
    store.conversationId = 'conv-window';
    store.status = 'ready';
    store.hasMoreBefore = true;
    store.prevCursor = 42;
    store.revision = 7;

    let requestCount = 0;
    let resolveFirstRequest: (result: LoadBeforeResult) => void = () => {
      throw new Error('first request resolver was not initialized');
    };
    const firstRequest = loadHistoryWindowBefore('conv-window', { keepTail: false, limit: 80 }, {
      store,
      loadBefore: async () => {
        requestCount += 1;
        store.startLoading('conv-window', 'before');
        return new Promise<LoadBeforeResult>((resolve) => {
          resolveFirstRequest = resolve;
        });
      },
    });

    const secondRequest = await loadHistoryWindowBefore('conv-window', { keepTail: false, limit: 80 }, {
      store,
      loadBefore: async () => {
        requestCount += 1;
        return 'prepended';
      },
    });

    expect(secondRequest).toBe('skipped');
    expect(requestCount).toBe(1);

    store.status = 'ready';
    store.loadingMode = null;
    resolveFirstRequest('prepended');
    await expect(firstRequest).resolves.toBe('prepended');
  });

  it('过程收起时只补到窗口装满为止，不为了补页把正在看的最终回答裁出窗口', async () => {
    const store = useMessageWindowStore();
    const seedWindow = (rowCount: number): void => {
      const dto: UiMessagesWindowReadyDto = {
        success: true,
        conversation_id: 'conv-window',
        messages: Array.from({ length: rowCount }, (_, index) => ConversationUiMessageSchema.parse({
          message_id: `step-${index}`, conversation_id: 'conv-window', turn_id: 'turn-1', role: 'assistant',
          message_type: 'final_answer', sort_seq: index + 42, timestamp: 100, content: 'step',
          payload: { answer_id: `step-${index}`, is_complete: true, completion_reason: 'terminal', first_token_at: 100 },
          merge_key: null, presentation: null, run_id: 'run-1',
        })),
        citation_dependencies: {},
        latest_context_usage: null,
        leading_turn: { user_message_id: 'user-long' },
        foldable_turn_ids: [],
        has_more_before: true,
        has_more_after: false,
        prev_cursor: 42,
        revision: 7,
      };
      store.replaceWithSnapshot(createMessageWindowSnapshot(dto, mapUiMessagesWindowDtoToRows(dto)));
    };
    const requested: number[] = [];
    const deps = {
      store,
      loadBefore: async (_id: string, cursor: number): Promise<LoadBeforeResult> => {
        requested.push(cursor);
        return 'prepended';
      },
    };

    // 窗口里已有 240 行，再补 80 行正好装满：加载。
    seedWindow(WINDOW_MAX_ROWS - 80);
    await expect(loadHistoryWindowBefore('conv-window', { keepTail: true, limit: 80 }, deps)).resolves.toBe('prepended');
    // 已经装满：收起状态下不再往前补；用户展开后往上滚（keepTail 为 false）照常翻页。
    seedWindow(WINDOW_MAX_ROWS);
    await expect(loadHistoryWindowBefore('conv-window', { keepTail: true, limit: 80 }, deps)).resolves.toBe('skipped');
    await expect(loadHistoryWindowBefore('conv-window', { keepTail: false, limit: 80 }, deps)).resolves.toBe('prepended');
    expect(requested).toEqual([42, 42]);
  });
});
