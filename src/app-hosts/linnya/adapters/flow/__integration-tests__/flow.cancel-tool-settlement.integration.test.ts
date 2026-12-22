import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import express from 'express';
import { createPinia, setActivePinia } from 'pinia';
import { streamConversation } from '@/domains/conversation/services/conversationService';
import { useInteractiveRunStore } from '@/domains/conversation/features/interactive-run/store/interactiveRunStore';
import { resolveComposerRunControl } from '@/domains/conversation/features/interactive-run/functions/resolveComposerRunControl';
import { pauseInteractiveRun } from '@/domains/conversation/features/interactive-run/orchestration/pauseInteractiveRun';
import { cancelInteractiveRun } from '@/domains/conversation/features/interactive-run/orchestration/cancelInteractiveRun';
import { createConversationFlowRouter } from '../flow.router';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { createDurableFlowHarness, installRecoveryModelFixture } from '../__test-helpers__/createDurableFlowHarness';
import { EditFileTool } from 'src/tools/workspace/edit_file/EditFileTool';
import { readTail } from '../../persistence/event-store/ui-projection/sqliteUiMessagesReader';
import { SqliteExecutionCommit } from '../../persistence/execution-commit';
import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import { toolRegistry } from '../../tools/toolRegistry';
import type { BaseTool } from 'src/tools/types';
import { TOOL_RUN_CANCELLED_ERROR_CODE } from '@app/schemas';
import type { SSESink } from '../flow.schemas';

let baseUrl: string;
vi.mock('@/shared/services/aiService/common', () => ({
  getApiBaseUrl: async () => baseUrl,
  apiFetch: fetch,
}));

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

/** 仅替换具体 I/O；参数准入、返回值 receipt 与错误分类必须经过生产 Registry。 */
function installTool(tool: BaseTool): void {
  const getTool = toolRegistry.getTool.bind(toolRegistry);
  vi.spyOn(toolRegistry, 'getTool').mockImplementation(name => name === tool.name ? tool : getTool(name));
}

let directory: string;
let fixture: Awaited<ReturnType<typeof createDurableFlowHarness>> | undefined;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-cancel-settlement-'));
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  installRecoveryModelFixture();
});
afterEach(() => {
  fixture?.close();
  fixture = undefined;
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

describe('cancel through real Graph, SQLite, durable tool projection and Host completion', () => {
  it.each(['pause', 'cancel'] as const)('首包前通过新连接给出的身份请求 %s，中断模型且不执行工具', async command => {
    setActivePinia(createPinia());
    const conversationId = 'early-control';
    const entered = barrier();
    const harness = await createDurableFlowHarness(join(directory, 'early.sqlite'), [{
      // 上游尚未返回首包，只有真实的运行中止信号才能放行。
      assertCall: async ({ request }) => {
        if (!request.signal) throw new Error('Missing model abort signal');
        entered.release();
        await once(request.signal, 'abort');
      },
      toolCalls: [{ name: 'edit_file', argumentsJson: JSON.stringify({
        locator: 'workspace:/fixture.md', old_string: 'before', new_string: 'after',
      }) }],
    }]);
    fixture = harness;
    const app = express();
    app.use('/api/v1/conversation', createConversationFlowRouter(harness.flow));
    const server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing HTTP port');
      baseUrl = `http://127.0.0.1:${address.port}`;
      const store = useInteractiveRunStore();
      const controller = new AbortController();
      store.beginStart(conversationId, controller);
      const admitted = barrier();
      const events: string[] = [];
      const reading = streamConversation({
        conversation_id: conversationId,
        new_events: [{ type: 'user_input', content: 'Edit', source: 'user', timestamp: 1 }],
        options: { promptKey: 'default', model_id: 'scripted-test-model' },
      }, {
        onUserInputCommitted() { events.push('user_input_committed'); },
        onEvent(event) {
          events.push(event.type);
          store.observeEvent(event);
          if (event.type === 'run_status' && event.status === 'pending') admitted.release();
        },
      }, controller.signal);
      await Promise.race([Promise.all([admitted.promise, entered.promise]), reading]);
      expect(events).toEqual(['user_input_committed', 'run_status']);
      const run = store.snapshotFor(conversationId);
      expect(resolveComposerRunControl({ run, hasDraft: false, extensionStreaming: false }))
        .toEqual({ action: 'pause', disabled: false });
      expect((await harness.flow.getForegroundRunSettlement(conversationId, RunIdSchema.parse(run?.runId))).run)
        .toMatchObject({ run_id: run?.runId, execution_id: run?.executionId, status: 'running' });
      if (command === 'pause') await pauseInteractiveRun(conversationId);
      else await cancelInteractiveRun(conversationId);
      await reading;
      const status = command === 'pause' ? 'paused' : 'cancelled';
      expect(store.snapshotFor(conversationId)).toMatchObject({ status, runId: run?.runId });
      expect(await harness.runtime.supervisor.peek(RunIdSchema.parse(run?.runId))).toMatchObject({ status });
      expect(harness.ai.getCalls()).toHaveLength(1);
      expect(harness.ai.getCalls()[0].request.signal?.aborted).toBe(true);
      expect(harness.getToolExecutions()).toEqual([]);
      const { events: facts } = await harness.eventStore.readEvents(conversationId, { limit: 100 });
      expect(facts.filter(event => event.type === 'user_input')).toHaveLength(1);
      expect(facts.map(event => event.type)).not.toContain('run_status');
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('原 run 暂停后继续并取消，累计预算与最后提交的 checkpoint 相同，不再叠加暂停前预算', async () => {
    const entered = barrier();
    const tool = new EditFileTool();
    installTool(tool);
    vi.spyOn(tool, 'run').mockImplementation(async (_args, context) => {
      const signal = context.abortSignal;
      if (!signal) throw new Error('Expected abort signal');
      entered.release();
      return new Promise((_resolve, reject) => signal.addEventListener('abort',
        () => reject(new DOMException('Cancelled', 'AbortError')), { once: true }));
    });
    fixture = await createDurableFlowHarness(join(directory, 'resumed-cancel.sqlite'), [
      { throwAfterEvents: new Error('Network interruption') },
      { toolCalls: [{ id: 'resumed-edit', name: 'edit_file', argumentsJson: JSON.stringify({
        locator: 'workspace:/fixture.md', old_string: 'before', new_string: 'after',
      }) }] },
    ]);
    const conversationId = 'resumed-cancel';
    await fixture.flow.next({ conversation_id: conversationId,
      new_events: [{ type: 'user_input', content: 'Edit', source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});
    const paused = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
    if (!paused?.pause?.settled || !paused.execution_id) throw new Error('Expected durable pause');
    const runId = RunIdSchema.parse(paused.run_id);
    const originalBudget = (await fixture.runtime.supervisor.peek(runId))?.iterationsUsed;
    expect(originalBudget).toBeGreaterThan(0);
    const continuing = fixture.flow.continueRun(paused.run_id, {
      conversation_id: conversationId, expected_execution_id: paused.execution_id,
      expected_updated_at: paused.pause.updated_at,
    }, () => {});
    const outcome = Promise.allSettled([continuing]);
    await entered.promise;
    const durableBudget = (await fixture.checkpointer.load(paused.run_id))?.local?.executorLocal?.stepCount;
    expect(durableBudget).toBeGreaterThan(originalBudget ?? 0);
    await expect(fixture.flow.cancelRun(paused.run_id, conversationId, 'Budget exhausted'))
      .resolves.toMatchObject({ terminal_status: 'cancelled' });
    expect((await outcome)[0].status).toBe('fulfilled');
    expect((await fixture.runtime.supervisor.peek(runId))?.iterationsUsed).toBe(durableBudget);
    const metrics = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events
      .filter(event => event.type === 'run_execution_metrics');
    expect(metrics[metrics.length - 1]?.metadata).toMatchObject({ run_iterations_used: durableBudget });
    expect(metrics[metrics.length - 1]?.metadata).not.toHaveProperty('execution_steps_used');
    expect(await fixture.checkpointer.load(paused.run_id)).toBeNull();
  });

  it('取消与工具成功边界排队竞争时，不丢成功结果也不执行下一个调用', async () => {
    const enteredCommit = barrier();
    const releaseCommit = barrier();
    const originalFactory = SqliteExecutionCommit.prototype.forExecution;
    vi.spyOn(SqliteExecutionCommit.prototype, 'forExecution').mockImplementation(function (this: SqliteExecutionCommit, runId, executionId) {
      const writer = originalFactory.call(this, runId, executionId);
      return async input => {
        if (input.checkpoint.executionStatus === 'ready' && input.events.some(
          row => row.event.type === 'tool_output' && row.event.tool_call_id === 'race-active',
        )) {
          enteredCommit.release();
          await releaseCommit.promise;
        }
        return writer(input);
      };
    });
    const tool = new EditFileTool();
    installTool(tool);
    const execute = vi.spyOn(tool, 'run').mockResolvedValue(JSON.stringify({ observation: 'Committed', data: {} }));
    fixture = await createDurableFlowHarness(join(directory, 'race.sqlite'), [{
      toolCalls: ['race-active', 'race-pending'].map(id => ({ id, name: 'edit_file', argumentsJson: JSON.stringify({
        locator: 'workspace:/fixture.md', old_string: 'before', new_string: 'after',
      }) })),
    }]);
    const conversationId = 'cancel-commit-race';
    const executing = fixture.flow.next({ conversation_id: conversationId,
      new_events: [{ type: 'user_input', content: 'Edit', source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});
    const executionOutcome = Promise.allSettled([executing]);
    await enteredCommit.promise;
    const active = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
    if (!active) throw new Error('Expected active run');
    const cancelled = fixture.flow.cancelRun(active.run_id, conversationId, 'commit race');
    // 观察正式 RunRegistry 的取消事实，随后释放已经排队的 ready checkpoint。
    await vi.waitFor(async () => {
      expect((await fixture?.runtime.supervisor.findByConversation(conversationId))?.find(run => run.runId === active.run_id)?.status).toBe('cancelled');
    });
    releaseCommit.release();
    await expect(cancelled).resolves.toMatchObject({ terminal_status: 'cancelled' });
    expect((await executionOutcome)[0].status).toBe('fulfilled');
    expect(execute).toHaveBeenCalledOnce();
    const outputs = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events
      .filter(event => event.type === 'tool_output');
    expect(outputs.map(event => [event.tool_call_id, event.status]))
      .toEqual([['race-active', 'success'], ['race-pending', 'error']]);
  });

  it.each(['aborted', 'committed'] as const)(
    '等待在途 edit_file 收尾并配对全部工具，实际编辑结果=%s', async outcome => {
      const entered = barrier();
      const abortSeen = barrier();
      const finishTool = barrier();
      const tool = new EditFileTool();
      installTool(tool);
      // 只控制文档 I/O 的完成点；Agent、ToolNode、事实写入和 UI reader 全走正式链路。
      const execute = vi.spyOn(tool, 'run').mockImplementation(async (_args, context) => {
        const signal = context.abortSignal;
        if (!signal) throw new Error('Expected execution abort signal');
        signal.addEventListener('abort', abortSeen.release, { once: true });
        entered.release();
        await abortSeen.promise;
        await finishTool.promise;
        if (outcome === 'aborted') throw new DOMException('Edit cancelled', 'AbortError');
        return JSON.stringify({ observation: 'Edit committed before cancellation', data: { committed: true } });
      });
      fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [{
        toolCalls: ['edit-active', 'edit-pending'].map(id => ({
          id, name: 'edit_file', argumentsJson: JSON.stringify({
            locator: 'workspace:/fixture.md', old_string: 'before', new_string: 'after',
          }),
        })),
      }]);
      const conversationId = 'cancel-edit-conversation';
      const live: Parameters<SSESink>[0][] = [];
      const executing = fixture.flow.next({
        conversation_id: conversationId,
        new_events: [{ type: 'user_input', content: 'Edit the document', source: 'user', timestamp: 1 }],
        options: { promptKey: 'default', model_id: 'scripted-test-model' },
      }, event => live.push(event));
      const executionOutcome = Promise.allSettled([executing]);
      await entered.promise;
      const active = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
      if (!active) throw new Error('Expected active root run');
      let settled = false;
      const cancelling = fixture.flow.cancelRun(active.run_id, conversationId, 'test cancellation')
        .then(result => { settled = true; return result; });
      await abortSeen.promise;
      expect(settled).toBe(false);
      finishTool.release();
      await expect(cancelling).resolves.toMatchObject({ terminal_status: 'cancelled' });
      expect((await executionOutcome)[0].status).toBe('fulfilled');
      expect(execute).toHaveBeenCalledOnce();

      const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
      expect(events.some(event => event.type === 'error')).toBe(false);
      expect(live.some(event => event.type === 'error')).toBe(false);
      const outputs = events.filter(event => event.type === 'tool_output');
      expect(outputs.filter(event => event.tool_call_id === 'edit-active')).toHaveLength(1);
      expect(outputs.filter(event => event.tool_call_id === 'edit-pending')).toHaveLength(1);
      expect(outputs.find(event => event.tool_call_id === 'edit-active')?.status)
        .toBe(outcome === 'committed' ? 'success' : 'error');
      expect(outputs.find(event => event.tool_call_id === 'edit-pending')?.status).toBe('error');

      const window = readTail(fixture.db, conversationId, 100);
      if (window.status !== 'ready') throw new Error('Expected durable UI window');
      const cards = window.messages.filter(message => message.message_type === 'tool_calls');
      expect(cards).toHaveLength(2);
      expect(cards.every(card => card.payload.status !== 'loading')).toBe(true);
      // 被取消的调用在实时事件和重新打开后都带同一个取消码；已经写成的那次编辑没有。
      const cancelledCalls = outcome === 'committed' ? ['edit-pending'] : ['edit-active', 'edit-pending'];
      expect(cards.flatMap(card => card.payload.error_code === TOOL_RUN_CANCELLED_ERROR_CODE
        ? [card.payload.tool_call_id] : []).sort()).toEqual(cancelledCalls);
      expect(live.flatMap(event => event.type === 'tool_output' && event.error_code === TOOL_RUN_CANCELLED_ERROR_CODE
        ? [event.tool_call_id] : []).sort()).toEqual(cancelledCalls);
      await expect(fixture.flow.cancelRun(active.run_id, conversationId, 'retry'))
        .resolves.toMatchObject({ outcome: 'already_terminal', terminal_status: 'cancelled' });
    },
  );

  it('取消之前就失败的调用仍是失败，只有随运行停下的调用标为取消', async () => {
    const entered = barrier();
    const tool = new EditFileTool();
    installTool(tool);
    vi.spyOn(tool, 'run')
      .mockImplementationOnce(async () => { throw new Error('Document is locked'); })
      .mockImplementationOnce(async (_args, context) => {
        const signal = context.abortSignal;
        if (!signal) throw new Error('Expected execution abort signal');
        entered.release();
        return new Promise((_resolve, reject) => signal.addEventListener('abort',
          () => reject(new DOMException('Edit cancelled', 'AbortError')), { once: true }));
      });
    fixture = await createDurableFlowHarness(join(directory, 'failed-then-cancelled.sqlite'), [{
      toolCalls: ['edit-failed', 'edit-stopped'].map(id => ({
        id, name: 'edit_file', argumentsJson: JSON.stringify({
          locator: 'workspace:/fixture.md', old_string: 'before', new_string: 'after',
        }),
      })),
    }]);
    const conversationId = 'failed-then-cancelled';
    const executing = fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{ type: 'user_input', content: 'Edit the document', source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});
    await entered.promise;
    const active = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
    if (!active) throw new Error('Expected active root run');
    await fixture.flow.cancelRun(active.run_id, conversationId, 'test cancellation');
    await executing;

    const window = readTail(fixture.db, conversationId, 100);
    if (window.status !== 'ready') throw new Error('Expected durable UI window');
    const cards = window.messages.flatMap(message => message.message_type === 'tool_calls' ? [message.payload] : []);
    const failed = cards.find(card => card.tool_call_id === 'edit-failed');
    expect(failed?.status).toBe('error');
    expect(failed?.error).toContain('Document is locked');
    expect(failed?.error_code).not.toBe(TOOL_RUN_CANCELLED_ERROR_CODE);
    expect(cards.find(card => card.tool_call_id === 'edit-stopped'))
      .toMatchObject({ status: 'error', error_code: TOOL_RUN_CANCELLED_ERROR_CODE });
  });
});
