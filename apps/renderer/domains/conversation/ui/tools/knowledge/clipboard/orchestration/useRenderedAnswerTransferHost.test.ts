// @vitest-environment jsdom
import { effectScope, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestAnswerMessage } from '../../../../../testing/functions/createConversationTestMessage';
import { useRenderedAnswerTransferHost } from './useRenderedAnswerTransferHost';

async function startCopy() {
  const scope = effectScope();
  const host = scope.run(useRenderedAnswerTransferHost);
  if (!host) throw new Error('回答宿主未创建');
  const container = document.createElement('div');
  container.className = 'message-type-final_answer';
  const body = document.createElement('div');
  body.className = 'markstream-message-renderer';
  container.append(body);
  host.hostRef.value = { rootElement: container };
  const consume = vi.fn(() => body.textContent);
  const result = host.port.withRenderedAnswers({
    answers: [createTestAnswerMessage({ id: 'a', content: '完整正文', timestamp: 1 })],
  }, consume);
  await nextTick();
  await nextTick();
  return { scope, body, consume, result };
}

describe('离屏回答复制', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('正文仍变化时继续等待，连续两帧相同后只复制一次', async () => {
    vi.useFakeTimers();
    const { scope, body, consume, result } = await startCopy();
    body.textContent = '完整';
    vi.advanceTimersToNextFrame();
    body.textContent = '完整正文';
    vi.advanceTimersToNextFrame();
    expect(consume).not.toHaveBeenCalled();
    vi.advanceTimersToNextFrame();
    await expect(result).resolves.toBe('完整正文');
    expect(consume).toHaveBeenCalledOnce();
    scope.stop();
  });

  it('画布卸载时结束等待，不再读旧行写入剪贴板', async () => {
    vi.useFakeTimers();
    const { scope, consume, result } = await startCopy();
    vi.advanceTimersToNextFrame();
    scope.stop();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(vi.getTimerCount()).toBe(0);
    expect(consume).not.toHaveBeenCalled();
  });
});
