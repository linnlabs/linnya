import { runSupervisor } from '@linnlabs/linnkit/runtime-kernel';
import type { ConversationNextRequest } from '@app/schemas';
import { describe, expect, it } from 'vitest';
import { startFlowRun } from '../orchestration/startFlowRun';

const request: ConversationNextRequest = { conversation_id: 'conversation-1', new_events: [] };

describe('外部调用提交运行：登记处的裁决 → 调用方看到的错误', () => {
  it('会话刚被另一次调用占住时报“会话正忙”，可以重试', async () => {
    const occupied = new runSupervisor.RunConcurrencyKeyOccupiedError('conversation:conversation-1:foreground', 'run-1', 'run-2');
    await expect(startFlowRun({ nextDetached: async () => { throw occupied; } }, request))
      .rejects.toMatchObject({ code: 'conversation_busy', retryable: true, message: expect.stringContaining('conversation-1') });
  });

  it('其他失败原样抛出', async () => {
    const failure = new Error('disk full');
    await expect(startFlowRun({ nextDetached: async () => { throw failure; } }, request)).rejects.toBe(failure);
  });
});
