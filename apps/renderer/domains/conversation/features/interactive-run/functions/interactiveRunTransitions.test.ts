import { describe, expect, it } from 'vitest';
import type { SSEEvent } from '@linnlabs/linnkit/contracts';
import type { InteractiveRunSnapshot } from '../definitions/interactiveRun';
import { isInteractiveRunBusy, reduceInteractiveRunEvent } from './interactiveRunTransitions';
import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';

function waitEvent(conversationId: string, runId: string): SSEEvent {
  return {
    type: 'requires_user_interaction',
    id: `interaction-${conversationId}`,
    timestamp: 1,
    conversation_id: conversationId,
    turn_id: `turn-${conversationId}`,
    run_id: RunIdSchema.parse(runId),
    execution_id: `execution-${conversationId}`,
    lane: 'foreground',
    visibility: 'conversation',
    interaction_id: `interaction-${conversationId}`,
    tool_call_id: ToolCallIdSchema.parse(`tool-${conversationId}`),
    checkpoint_revision: 3,
    resume_token: `token-${conversationId}`,
    interaction_status: 'pending',
    form: { questions: [{ id: 'goal', prompt: 'What is the goal?' }] },
  };
}

describe('interactive run transitions', () => {
  it('keeps awaiting_user busy after the transport stream ends', () => {
    const awaiting = reduceInteractiveRunEvent(undefined, waitEvent('conversation-a', 'run-a'));
    const afterTransportEnd = reduceInteractiveRunEvent(awaiting, {
      type: 'transport_end',
      id: 'end-a',
      timestamp: 2,
      conversation_id: 'conversation-a',
      turn_id: 'turn-conversation-a',
      run_id: RunIdSchema.parse('run-a'),
      execution_id: 'execution-conversation-a',
      lane: 'foreground',
      visibility: 'conversation',
      reason: 'complete',
    });

    expect(afterTransportEnd).toEqual(awaiting);
    expect(isInteractiveRunBusy(afterTransportEnd)).toBe(true);
  });

  it('run_status 是业务终态的唯一实时来源，transport completion 不参与推断', () => {
    const running = reduceInteractiveRunEvent(undefined, {
      type: 'thought',
      id: 'thought-running',
      conversation_id: 'conv-running',
      turn_id: 'turn-running',
      run_id: RunIdSchema.parse('run-running'),
      execution_id: 'execution-running',
      lane: 'foreground',
      visibility: 'conversation',
      timestamp: 1,
      content: 'working',
      is_complete: true,
    });

    const afterEnd = reduceInteractiveRunEvent(running, {
      type: 'run_status',
      id: 'status-running',
      conversation_id: 'conv-running',
      turn_id: 'turn-running',
      run_id: RunIdSchema.parse('run-running'),
      execution_id: 'execution-running',
      lane: 'foreground',
      visibility: 'conversation',
      timestamp: 2,
      status: 'running',
    });

    expect(afterEnd?.status).toBe('running');
  });

  it('isolates concurrent conversations and ignores auxiliary title events', () => {
    const conversationA = reduceInteractiveRunEvent(
      undefined,
      waitEvent('conversation-a', 'run-a')
    );
    const conversationB = reduceInteractiveRunEvent(undefined, {
      type: 'thought',
      id: 'thought-b',
      timestamp: 1,
      conversation_id: 'conversation-b',
      turn_id: 'turn-b',
      run_id: RunIdSchema.parse('run-b'),
      execution_id: 'execution-b',
      lane: 'foreground',
      visibility: 'conversation',
      content: 'working',
      is_complete: false,
    });
    const titleEvent: SSEEvent = {
      type: 'final_answer',
      id: 'title-answer',
      timestamp: 2,
      conversation_id: 'conversation-a',
      turn_id: 'title-turn',
      run_id: RunIdSchema.parse('title-run'),
      execution_id: 'title-execution',
      lane: 'auxiliary',
      visibility: 'none',
      answer_id: 'title',
      content: 'Generated title',
      completion_reason: 'terminal',
    };

    expect(conversationA?.runId).toBe('run-a');
    expect(conversationB?.runId).toBe('run-b');
    expect(reduceInteractiveRunEvent(conversationA, titleEvent)).toBe(conversationA);
  });

  it('提交问卷后忽略旧 execution 的迟到事件，直到新 resume transport 接管', () => {
    const current: InteractiveRunSnapshot = {
      conversationId: 'conversation-a',
      runId: 'run-a',
      turnId: 'turn-a',
      executionId: 'execution-before-resume',
      status: 'submitting',
      pendingInteraction: {
        interactionId: 'interaction-a',
        runId: 'run-a',
        toolCallId: 'tool-a',
        checkpointRevision: 3,
        resumeToken: 'resume-a',
      },
    };

    const staleEnd: SSEEvent = {
      type: 'run_status',
      id: 'stale-status',
      timestamp: 2,
      conversation_id: 'conversation-a',
      turn_id: 'turn-a',
      run_id: RunIdSchema.parse('run-a'),
      execution_id: 'execution-before-resume',
      lane: 'foreground',
      visibility: 'conversation',
      status: 'awaiting_user',
    };
    expect(reduceInteractiveRunEvent(current, staleEnd)).toBe(current);

    const resumedEnd: SSEEvent = {
      ...staleEnd,
      id: 'resumed-status',
      execution_id: 'execution-after-resume',
      status: 'running',
    };
    expect(reduceInteractiveRunEvent(current, resumedEnd)).toMatchObject({
      runId: 'run-a',
      executionId: 'execution-after-resume',
      status: 'running',
    });
  });

  it('活跃 foreground run 忽略同 conversation 其它 run 的迟到事件', () => {
    const current: InteractiveRunSnapshot = {
      conversationId: 'conversation-a',
      runId: 'run-current',
      turnId: 'turn-current',
      executionId: 'execution-current',
      status: 'running',
    };
    const staleEnd: SSEEvent = {
      type: 'run_status',
      id: 'stale-status',
      timestamp: 2,
      conversation_id: 'conversation-a',
      turn_id: 'turn-stale',
      run_id: RunIdSchema.parse('run-stale'),
      execution_id: 'execution-stale',
      lane: 'foreground',
      visibility: 'conversation',
      status: 'completed',
    };

    expect(reduceInteractiveRunEvent(current, staleEnd)).toBe(current);
  });
  it.each(['pausing', 'cancelling'] as const)('排队进度不能撤销 %s，但正式结算仍生效', status => {
    const current: InteractiveRunSnapshot = {
      conversationId: 'conversation-a', runId: 'run-a',
      turnId: 'turn-a', executionId: 'execution-a', status,
    };
    const progress: SSEEvent = {
      type: 'thought', id: 'queued-progress', timestamp: 2,
      conversation_id: 'conversation-a', turn_id: 'turn-a',
      run_id: RunIdSchema.parse('run-a'), execution_id: 'execution-a',
      lane: 'foreground', visibility: 'conversation',
      content: 'queued before control request', is_complete: true,
    };
    expect(reduceInteractiveRunEvent(current, progress)).toBe(current);
    const running: SSEEvent = {
      type: 'run_status', id: 'queued-running', timestamp: 3,
      conversation_id: 'conversation-a', turn_id: 'turn-a',
      run_id: RunIdSchema.parse('run-a'), execution_id: 'execution-a',
      lane: 'foreground', visibility: 'conversation', status: 'running',
    };
    expect(reduceInteractiveRunEvent(current, running)).toBe(current);
    const settled = reduceInteractiveRunEvent(current, {
      ...running, status: status === 'pausing' ? 'paused' : 'cancelled',
    });
    expect(settled?.status).toBe(status === 'pausing' ? 'paused' : 'cancelled');
  });

});

function retryNotice(status: 'waiting' | 'retrying' | 'failed', executionId: string): SSEEvent {
  return {
    type: 'llm_retry',
    id: `retry-${status}`,
    conversation_id: 'conversation-retry',
    turn_id: 'turn-retry',
    run_id: RunIdSchema.parse('run-retry'),
    execution_id: executionId,
    lane: 'foreground',
    visibility: 'conversation',
    timestamp: 1,
    retry_id: 'retry-1',
    status,
    category: 'rate_limit',
    attempt: status === 'failed' ? 0 : 1,
    max_retries: 3,
    total_attempts: 1,
    started_at: 1,
    delay_ms: 0,
    error: 'Too Many Requests',
    error_code: 'llm.rate_limited',
  };
}

describe('首轮请求就在重试时的运行状态', () => {
  it('还没有任何其他事件时，进行中的重试说明本次执行已经开跑', () => {
    const next = reduceInteractiveRunEvent(
      { conversationId: 'conversation-retry', status: 'starting' },
      retryNotice('waiting', 'execution-retry')
    );

    expect(next).toMatchObject({
      status: 'running',
      runId: 'run-retry',
      executionId: 'execution-retry',
    });
  });

  it('重试通知不能把已暂停的运行改回执行中，结束类通知也不改状态', () => {
    const paused: InteractiveRunSnapshot = {
      conversationId: 'conversation-retry',
      runId: 'run-retry',
      executionId: 'execution-retry',
      status: 'paused',
    };
    const starting: InteractiveRunSnapshot = {
      conversationId: 'conversation-retry',
      status: 'starting',
    };

    expect(reduceInteractiveRunEvent(paused, retryNotice('waiting', 'execution-retry'))).toBe(paused);
    expect(reduceInteractiveRunEvent(starting, retryNotice('failed', 'execution-retry'))).toBe(starting);
  });

  it('继续运行时忽略上一次执行迟到的重试通知', () => {
    const continuing: InteractiveRunSnapshot = {
      conversationId: 'conversation-retry',
      runId: 'run-retry',
      executionId: 'execution-old',
      status: 'continuing',
    };

    expect(reduceInteractiveRunEvent(continuing, retryNotice('waiting', 'execution-old'))).toBe(continuing);
    expect(reduceInteractiveRunEvent(continuing, retryNotice('waiting', 'execution-new'))).toMatchObject({
      status: 'running',
      executionId: 'execution-new',
    });
  });
});
