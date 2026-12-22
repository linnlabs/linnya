import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { RunIdSchema } from '@linnlabs/linnkit/contracts';

const { apiFetchMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn<typeof fetch>(),
}));

vi.mock('@/shared/services/aiService/common', () => ({
  apiFetch: apiFetchMock,
  getApiBaseUrl: async () => 'http://conversation.test',
}));

vi.mock('../../client-notices/orchestration/clientNoticeApi', () => ({ sendClientNotice: vi.fn(async () => { throw new Error('notice offline'); }) }));

import { useClientNoticeStore } from '../../client-notices';
import { useInteractiveRunStore } from '../store/interactiveRunStore';
import { cancelInteractiveRun } from './cancelInteractiveRun';

function createCancellationResponse(
  body:
    | {
        readonly outcome: 'cancelled';
        readonly terminal_status: 'cancelled';
      }
    | {
        readonly outcome: 'already_terminal';
        readonly terminal_status: 'completed' | 'failed' | 'cancelled';
      },
): Response {
  return new Response(JSON.stringify({
    success: true,
    run_id: 'run-1',
    ...body,
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('cancelInteractiveRun', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    apiFetchMock.mockReset();
  });

  it('编辑紧跟发送时保留原连接，收到接纳身份后才向后台取消', async () => {
    const store = useInteractiveRunStore();
    const controller = new AbortController();
    store.beginStart('conversation-1', controller);
    apiFetchMock.mockResolvedValueOnce(createCancellationResponse({
      outcome: 'cancelled', terminal_status: 'cancelled',
    }));
    const cancelling = cancelInteractiveRun('conversation-1', {
      reason: 'rerun_replaced_foreground_run', reconcileSettledView: async () => {},
    });
    expect(controller.signal.aborted).toBe(false);
    expect(store.snapshotFor('conversation-1')?.status).toBe('starting');
    expect(apiFetchMock).not.toHaveBeenCalled();
    store.observeEvent({
      type: 'run_status', status: 'pending', id: 'admission', timestamp: 1,
      conversation_id: 'conversation-1', turn_id: 'turn-1', run_id: RunIdSchema.parse('run-1'),
      execution_id: 'execution-1', lane: 'foreground', visibility: 'conversation',
    });
    await expect(cancelling).resolves.toBe(true);
    expect(apiFetchMock).toHaveBeenCalledExactlyOnceWith(
      'http://conversation.test/api/v1/conversation/runs/run-1/cancel',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(controller.signal.aborted).toBe(true);
    expect(store.snapshotFor('conversation-1')?.status).toBe('cancelled');
  });

  it('接纳失败恢复旧暂停时，等待中的取消不能改写旧运行', async () => {
    const store = useInteractiveRunStore();
    store.beginStart('conversation-1', new AbortController());
    const cancelling = cancelInteractiveRun('conversation-1');
    store.synchronizeSnapshot('conversation-1', {
      conversationId: 'conversation-1', runId: 'previous', status: 'paused',
    });
    await expect(cancelling).resolves.toBe(false);
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(store.snapshotFor('conversation-1')?.status).toBe('paused');
  });

  it('取消命令失败后以服务端 active-run 为准恢复 awaiting_user，不永久卡在 cancelling', async () => {
    const store = useInteractiveRunStore();
    store.synchronizeSnapshot('conversation-1', {
      conversationId: 'conversation-1',
      runId: 'run-1',
      turnId: 'turn-1',
      executionId: 'execution-1',
      status: 'awaiting_user',
      pendingInteraction: {
        interactionId: 'interaction-1',
        runId: 'run-1',
        toolCallId: 'ask-ppt-requirements',
        checkpointRevision: 3,
        resumeToken: 'resume-1',
      },
    });
    apiFetchMock
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        conversation_id: 'conversation-1',
        run: {
          run_id: 'run-1',
          turn_id: 'turn-1',
          execution_id: 'execution-1',
          status: 'awaiting_user',
          lane: 'foreground',
          started_at: 1_000,
          pending_interaction: {
            interaction_id: 'interaction-1',
            run_id: 'run-1',
            tool_call_id: 'ask-ppt-requirements',
            checkpoint_revision: 3,
            resume_token: 'resume-1',
          },
        },
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));

    const reconcileSettledView = vi.fn<(conversationId: string) => Promise<void>>();
    await expect(cancelInteractiveRun('conversation-1', {
      reconcileSettledView,
    })).rejects.toThrow('HTTP 503');

    expect(store.snapshotFor('conversation-1')).toMatchObject({
      runId: 'run-1',
      status: 'awaiting_user',
      pendingInteraction: { interactionId: 'interaction-1' },
      error: expect.stringContaining('HTTP 503'),
    });
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    expect(reconcileSettledView).not.toHaveBeenCalled();
  });

  it('取消命令成功后固定 cancelled 状态并读取 durable tail', async () => {
    const store = useInteractiveRunStore();
    const controller = new AbortController();
    store.beginStart('conversation-1', controller);
    store.synchronizeSnapshot('conversation-1', {
      conversationId: 'conversation-1',
      runId: 'run-1',
      turnId: 'turn-1',
      executionId: 'execution-1',
      status: 'running',
    });
    apiFetchMock.mockResolvedValueOnce(createCancellationResponse({
      outcome: 'cancelled',
      terminal_status: 'cancelled',
    }));
    const reconcileSettledView = vi.fn(async () => {});

    await expect(cancelInteractiveRun('conversation-1', {
      reconcileSettledView,
    })).resolves.toBe(true);

    expect(apiFetchMock.mock.calls[0]?.[1]).toMatchObject({
      body: JSON.stringify({
        conversation_id: 'conversation-1',
        reason: 'user_cancelled',
      }),
    });

    expect(controller.signal.aborted).toBe(true);
    expect(store.snapshotFor('conversation-1')).toMatchObject({
      runId: 'run-1',
      status: 'cancelled',
    });
    expect(reconcileSettledView).toHaveBeenCalledOnce();
    expect(reconcileSettledView).toHaveBeenCalledWith('conversation-1');
  });

  it('自然完成赢过取消时按 Host 终态收敛，不发起 active-run 错误对账', async () => {
    const store = useInteractiveRunStore();
    const controller = new AbortController();
    store.beginStart('conversation-1', controller);
    store.synchronizeSnapshot('conversation-1', {
      conversationId: 'conversation-1',
      runId: 'run-1',
      turnId: 'turn-1',
      executionId: 'execution-1',
      status: 'running',
    });
    apiFetchMock.mockResolvedValueOnce(createCancellationResponse({
      outcome: 'already_terminal',
      terminal_status: 'completed',
    }));
    const reconcileSettledView = vi.fn(async () => {});

    await expect(cancelInteractiveRun('conversation-1', {
      reconcileSettledView,
    })).resolves.toBe(true);

    expect(controller.signal.aborted).toBe(true);
    expect(store.snapshotFor('conversation-1')).toMatchObject({
      runId: 'run-1',
      status: 'completed',
    });
    expect(apiFetchMock).toHaveBeenCalledOnce();
    expect(reconcileSettledView).toHaveBeenCalledWith('conversation-1');
  });

  it('durable tail 读取失败时保持 cancelled，并明确报告收尾失败', async () => {
    const store = useInteractiveRunStore();
    store.beginStart('conversation-1', new AbortController());
    store.synchronizeSnapshot('conversation-1', {
      conversationId: 'conversation-1',
      runId: 'run-1',
      turnId: 'turn-1',
      executionId: 'execution-1',
      status: 'running',
    });
    apiFetchMock.mockResolvedValueOnce(createCancellationResponse({
      outcome: 'cancelled',
      terminal_status: 'cancelled',
    }));

    await expect(cancelInteractiveRun('conversation-1', {
      reconcileSettledView: async () => {
        throw new Error('tail unavailable');
      },
    })).rejects.toThrow(
      'Run run-1 settled as cancelled, but durable conversation reconciliation failed: tail unavailable',
    );

    expect(store.snapshotFor('conversation-1')).toMatchObject({
      runId: 'run-1',
      status: 'cancelled',
      error: expect.stringContaining('durable conversation reconciliation failed'),
    });
    expect(useClientNoticeStore().entries).toHaveLength(0);
  });

  it('调用方传入的替换原因不会被伪装成用户点击取消', async () => {
    const store = useInteractiveRunStore();
    store.beginStart('conversation-1', new AbortController());
    store.synchronizeSnapshot('conversation-1', {
      conversationId: 'conversation-1',
      runId: 'run-1',
      turnId: 'turn-1',
      executionId: 'execution-1',
      status: 'running',
    });
    apiFetchMock.mockResolvedValueOnce(createCancellationResponse({
      outcome: 'cancelled',
      terminal_status: 'cancelled',
    }));

    await cancelInteractiveRun('conversation-1', {
      reason: 'rerun_replaced_foreground_run',
      reconcileSettledView: async () => {},
    });

    expect(apiFetchMock.mock.calls[0]?.[1]).toMatchObject({
      body: JSON.stringify({
        conversation_id: 'conversation-1',
        reason: 'rerun_replaced_foreground_run',
      }),
    });
  });

  it.each([
    ['成功', () => createCancellationResponse({ outcome: 'cancelled', terminal_status: 'cancelled' })],
    ['失败', () => new Response(null, { status: 503 })],
  ])('终态事件先到、对话已开始下一次运行时，迟到的%s响应不影响新的运行', async (_kind, createResponse) => {
    const store = useInteractiveRunStore();
    store.beginStart('conversation-1', new AbortController());
    store.synchronizeSnapshot('conversation-1', {
      conversationId: 'conversation-1', runId: 'run-1', executionId: 'execution-1', status: 'running',
    });
    let respond!: (response: Response) => void;
    apiFetchMock.mockReturnValueOnce(new Promise(resolve => { respond = resolve; }));
    const reconcileSettledView = vi.fn(async () => {});
    const cancelling = cancelInteractiveRun('conversation-1', { reconcileSettledView });

    store.observeEvent({
      type: 'run_status', status: 'cancelled', id: 'terminal', timestamp: 2,
      conversation_id: 'conversation-1', turn_id: 'turn-1', run_id: RunIdSchema.parse('run-1'),
      execution_id: 'execution-1', lane: 'foreground', visibility: 'conversation',
    });
    const next = new AbortController();
    store.beginStart('conversation-1', next);
    respond(createResponse());

    await expect(cancelling).resolves.toBe(true);
    expect(next.signal.aborted).toBe(false);
    expect(store.snapshotFor('conversation-1')).toMatchObject({ status: 'starting' });
    expect(store.snapshotFor('conversation-1')?.error).toBeUndefined();
    expect(apiFetchMock).toHaveBeenCalledOnce();
  });
});
