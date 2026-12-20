import { createPinia, setActivePinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import { createSSETransportEndEvent, serializeServerSentEventFrame } from '@linnlabs/linnkit/contracts';
import { createIncrementalUserInputEvent, ONE_SHOT_GENERATION_PATH, PromptKeys } from '@app/schemas';
import { runOneShot, streamAgentRun } from '@app/model-inference';
import { streamConversation } from '@/domains/conversation/services/conversationService';
import { readConversationActivityList } from '@/domains/conversation/features/conversation-activity/infrastructure/conversationActivityGateway';

vi.mock('@/domains/model-configuration', () => ({
  readAuxiliaryPurposeExecutionBinding: () => ({ modelId: 'title', reasoningEffort: null }),
  isAuxiliaryModelPurposeKey: () => false,
  readEffectiveModelPurposeBinding: () => 'review',
  readPrimaryReasoningEffort: () => null,
}));

afterEach(() => vi.unstubAllGlobals());

it('八段对话、独立审阅和自动标题同时开流时各用独立主机，对话状态仍从原地址读取', async () => {
  setActivePinia(createPinia());
  vi.stubGlobal('window', { electronAPI: { invoke: async () => ({ port: 3101, token: 'test-token' }) } });
  const streams: URL[] = [];
  const finish: Array<() => void> = [];
  const activity = { conversations: [] };
  const network = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v1/conversation/activity') return Response.json(activity);

    streams.push(url);
    const id = String(streams.length);
    const end = url.pathname === ONE_SHOT_GENERATION_PATH
      ? { type: 'result', text: '发布计划', truncated: false }
      : createSSETransportEndEvent(`end-${id}`, `conv-${id}`, `turn-${id}`, {
          execution_id: `exec-${id}`, reason: 'complete',
        });
    // 只先返回响应头，直到对话状态读完才放行所有 SSE 的结束帧。
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        finish.push(() => {
          const frame = serializeServerSentEventFrame({ event: end.type, data: JSON.stringify(end) });
          controller.enqueue(new TextEncoder().encode(frame));
          controller.close();
        });
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  vi.stubGlobal('fetch', network);

  const callbacks = { onEvent: vi.fn() };
  const conversations = Array.from({ length: 6 }, (_, index) => streamConversation({
    conversation_id: `conv-${index + 1}`, new_events: [createIncrementalUserInputEvent('生成计划')],
  }, callbacks));
  conversations.push(streamConversation({
    conversation_id: 'conv-7', expected_execution_id: 'previous', expected_updated_at: 1,
  }, callbacks, undefined, '/api/v1/conversation/runs/run-7/continue'));
  conversations.push(streamConversation({
    conversation_id: 'conv-8', run_id: 'run-8', interaction_id: 'question', resume_token: 'resume',
    checkpoint_revision: 1, tool_call_id: 'call', tool_name: 'ask_user', observation: '继续', data: {},
    interaction_status: 'submitted', interaction_submitted_at: 1,
  }, callbacks, undefined, '/api/v1/conversation/runs/run-8/interactions/question/respond'));
  const review = streamAgentRun({ prompt: '审阅计划', promptKey: PromptKeys.REVIEW, persist: false });
  const title = runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '生成计划' });

  await vi.waitFor(() => expect(streams).toHaveLength(10));
  await expect(readConversationActivityList()).resolves.toEqual(activity);
  expect(network.mock.calls.map(([url]) => url)).toContain('http://127.0.0.1:3101/api/v1/conversation/activity');
  expect(new Set(streams.map(url => url.hostname)).size).toBe(streams.length);
  for (const url of streams) {
    expect(url.hostname).toMatch(/^[^.]+\.localhost$/);
    expect(url.port).toBe('3101');
  }
  for (const [, init] of network.mock.calls) {
    expect(new Headers(init?.headers).get('X-API-Token')).toBe('test-token');
  }

  for (const release of finish) release();
  expect((await Promise.all(conversations)).every(result => result.kind === 'ended')).toBe(true);
  await review;
  await expect(title).resolves.toBe('发布计划');
});
