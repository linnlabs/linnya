import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import express from 'express';
import { createConversationFlowRouter } from '../flow.router';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptKeys, type ConversationNextRequest } from '@app/schemas';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import {
  setPluginRuntimeStateForTests,
  clearPluginRuntimeStateForTests,
} from '../../../plugin-registry/pluginRuntimeState';
import {
  createDurableFlowHarness,
  installRecoveryModelFixture,
} from '../__test-helpers__/createDurableFlowHarness';
import { BaseTool } from 'src/tools/types';
import { MarkdownDocumentService } from 'src/domains/markdown';
import { MarkdownCreateAnnotationsTool } from 'src/domains/markdown/tools';
import { generateRefId } from 'src/shared/utils/refIdGenerator';
import { createScriptedInferenceHarness } from '@linnlabs/linnkit/testkit';

const conversationId = 'auxiliary-settlement-conversation';
const firstTurn: ConversationNextRequest = {
  conversation_id: conversationId,
  new_events: [{ type: 'user_input', content: 'Plan the launch', source: 'user', timestamp: 1 }],
  options: { promptKey: 'default', model_id: 'scripted-test-model' },
};
/** 与 Renderer 自动生成对话标题的请求同形：不落库、辅助通道、单独的 turn。 */
const titleRequest: ConversationNextRequest = {
  conversation_id: conversationId,
  new_events: [{ type: 'user_input', content: 'Title for: Plan the launch', source: 'user', timestamp: 2 }],
  options: {
    promptKey: PromptKeys.CONVERSATION_TITLE,
    model_id: 'scripted-test-model',
    turn_id: 'conversation_title:generation-1',
    run_lane: 'auxiliary',
  },
};

const ref = generateRefId('review-root');
const review: ConversationNextRequest = {
  new_events: [{ type: 'user_input', content: '请审阅文档。', source: 'editor', timestamp: 1 }],
  options: {
    persist: false, history_mode: 'isolated', promptKey: PromptKeys.REVIEW,
    model_id: 'scripted-test-model', enableTools: true,
    agent_id: 'logicCheck', chunk_index: 0, total_chunks: 1, review_run_id: 'review-1',
    document_fragment: `document_id: review-doc\ndocument_version: 1\n[${ref}] 结论`,
  },
};

let directory: string;
let close: (() => void) | undefined;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-auxiliary-settlement-'));
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  installRecoveryModelFixture();
});
afterEach(async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  close?.();
  close = undefined;
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

type Harness = Awaited<ReturnType<typeof createDurableFlowHarness>>;

async function open(
  turns: Parameters<typeof createDurableFlowHarness>[1],
  tools: Parameters<typeof createDurableFlowHarness>[2] = [],
): Promise<Harness> {
  const fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), turns, tools);
  close = fixture.close;
  return fixture;
}

/** 不落库运行结束后的三项事实：runs 终态、SSE 里没有失败事件、SQLite 不留断点。 */
function readSettledFacts(fixture: Harness, eventTypes: readonly string[]) {
  return {
    runs: fixture.db.prepare('SELECT agent_spec_id, status, error_json FROM runs ORDER BY start_ts, rowid').all(),
    errorEvents: eventTypes.filter(type => type === 'error').length,
    checkpoints: fixture.db.prepare('SELECT count(*) AS count FROM engine_checkpoints').get(),
  };
}

describe('不落库的运行结算（生产恢复装配）', () => {
  it('生成标题的辅助运行正常结束：记为完成、不发失败事实、不留断点', async () => {
    const fixture = await open([{ contentChunks: ['Launch plan ready.'] }, { contentChunks: ['Launch plan'] }]);
    await fixture.flow.next(firstTurn, () => {});

    const eventTypes: string[] = [];
    await fixture.flow.next(titleRequest, event => { eventTypes.push(event.type); }, undefined, { persist: false });

    expect(readSettledFacts(fixture, eventTypes)).toEqual({
      runs: [
        { agent_spec_id: expect.any(String), status: 'completed', error_json: null },
        { agent_spec_id: PromptKeys.CONVERSATION_TITLE, status: 'completed', error_json: null },
      ],
      errorEvents: 0,
      checkpoints: { count: 0 },
    });
  });

  // 文档审阅这类不落库运行会调工具、走多轮模型，断点在轮次之间写入，结束时同样要释放。
  it('带工具的多步不落库运行正常结束：记为完成、不发失败事实、不留断点', async () => {
    class ReadFixture extends BaseTool {
      readonly name = 'read_file';
      readonly description = 'Read fixture';
      readonly parameters = { type: 'object' as const, properties: {}, required: [] };
      async run(): Promise<string> {
        return JSON.stringify({ data: { ok: true }, observation: 'Fixture content' });
      }
    }
    const fixture = await open(
      [
        { contentChunks: ['Ready.'] },
        { toolCalls: [{ id: 'read-review-source', name: 'read_file', argumentsJson: '{}' }] },
        { contentChunks: ['Review finished.'] },
      ],
      [new ReadFixture()],
    );
    await fixture.flow.next(firstTurn, () => {});

    const eventTypes: string[] = [];
    await fixture.flow.next({
      ...firstTurn,
      new_events: [{ type: 'user_input', content: 'Review the document', source: 'user', timestamp: 2 }],
    }, event => { eventTypes.push(event.type); }, undefined, { persist: false });

    expect(fixture.getToolExecutions()).toHaveLength(1);
    expect(readSettledFacts(fixture, eventTypes)).toEqual({
      runs: [
        { agent_spec_id: expect.any(String), status: 'completed', error_json: null },
        { agent_spec_id: expect.any(String), status: 'completed', error_json: null },
      ],
      errorEvents: 0,
      checkpoints: { count: 0 },
    });
  });

  it('无对话的审阅用正式工具保存批注，第二轮完成时只保留运行控制态与费用', async () => {
    const usage = { inputTokens: 11, outputTokens: 5, source: 'provider-response-usage', confidence: 'actual' } as const;
    const ai = createScriptedInferenceHarness([
      { canonicalUsage: usage, toolCalls: [{ id: 'annotate', name: 'markdown_create_annotations',
        arguments: { annotations_markdown: `[${ref}] 建议补充依据` } }] },
      { canonicalUsage: usage, contentChunks: ['已完成审阅。'] },
    ]);
    const fixture = await open(ai, [new MarkdownCreateAnnotationsTool()]);
    fixture.db.prepare(`INSERT INTO workspace_nodes (id, type, name, created_at, updated_at)
      VALUES ('review-doc', 'document', '待审文档', 1, 1)`).run();
    const store = new MarkdownDocumentService(fixture.db);
    store.createDocument('review-doc', {
      type: 'doc', content: [{ type: 'rootBlock', attrs: { id: 'review-root' }, content: [{
        type: 'baseBlock', attrs: { id: 'review-block' }, content: [{ type: 'text', text: '结论' }],
      }] }],
    });
    const eventTypes: string[] = [];
    const result = await fixture.flow.next(review, event => eventTypes.push(event.type), undefined, { persist: false });
    expect(ai.getCalls()).toHaveLength(2);
    expect(ai.getCalls()[1]?.messages.some(message => message.role === 'tool')).toBe(true);
    expect(store.getDocument('review-doc')?.content[0]?.attrs?.annotations).toMatchObject([
      { content: '建议补充依据', meta: { source: 'review', reviewRunId: 'review-1', agentId: 'logicCheck' } },
    ]);
    expect(store.getLatestVersion('review-doc')?.version_number).toBe(2);
    expect(eventTypes.slice(-2)).toEqual(['run_status', 'transport_end']);
    expect(readSettledFacts(fixture, eventTypes)).toEqual({ runs: [], errorEvents: 0, checkpoints: { count: 0 } });
    const runs = await fixture.runtime.supervisor.findByConversation(result.conversation_id);
    expect(runs).toMatchObject([{ status: 'completed', agentSpecId: 'review' }]);
    expect(fixture.runtime.costCollector.recoveryUsage(runs[0].runId)).toMatchObject({
      calls: 2, knownInputTokens: 22, knownOutputTokens: 10,
    });
    for (const table of ['conversations', 'events', 'agent_run_descriptors', 'agent_run_costs']) {
      expect(fixture.db.prepare(`SELECT * FROM ${table}`).all()).toEqual([]);
    }
  });

  it('独立审阅可以按运行取消，等待 Graph 清理后才返回终态', async () => {
    const ai = createScriptedInferenceHarness([{
      assertCall: ({ request }) => new Promise<void>(resolve => {
        request.signal?.addEventListener('abort', () => resolve(), { once: true });
      }),
    }]);
    const fixture = await open(ai, [new MarkdownCreateAnnotationsTool()]);
    const result = fixture.flow.next(review, () => {}, undefined, { persist: false });
    await vi.waitFor(() => expect(ai.getCalls()).toHaveLength(1));
    const { runs } = await fixture.runtime.supervisor.list({ status: 'running' });
    const [run] = runs;
    expect(await fixture.checkpointer.load(run.runId)).not.toBeNull();
    await expect(fixture.flow.cancelRun(run.runId, run.conversationId, '停止审阅'))
      .resolves.toMatchObject({ terminal_status: 'cancelled' });
    await result;
    expect(ai.getCalls()[0].request.signal?.aborted).toBe(true);
    expect((await fixture.runtime.supervisor.peek(run.runId))?.status).toBe('cancelled');
    expect(await fixture.checkpointer.load(run.runId)).toBeNull();
    expect(fixture.db.prepare('SELECT * FROM conversations').all()).toEqual([]);
  });

  it('断开审阅请求会中止模型，重新打开执行中的快照只结算遗留运行、不重放工具', async () => {
    const ai = createScriptedInferenceHarness([{
      assertCall: ({ request }) => new Promise<void>(resolve => {
        request.signal?.addEventListener('abort', () => resolve(), { once: true });
      }),
    }]);
    const fixture = await open(ai, [new MarkdownCreateAnnotationsTool()]);
    const app = express();
    app.use('/api/v1/conversation', createConversationFlowRouter(fixture.flow));
    const server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const controller = new AbortController();
    const backup = join(directory, 'interrupted.sqlite');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('缺少测试服务端口');
      const response = fetch(`http://127.0.0.1:${address.port}/api/v1/conversation/next`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(review), signal: controller.signal,
      });
      const finished = Promise.allSettled([response]);
      await vi.waitFor(() => expect(ai.getCalls()).toHaveLength(1));
      const [run] = (await fixture.runtime.supervisor.list({ status: 'running' })).runs;
      expect(await fixture.checkpointer.load(run.runId)).not.toBeNull();
      await fixture.db.backup(backup);
      controller.abort();
      await finished;
      await vi.waitFor(async () => {
        expect(ai.getCalls()[0].request.signal?.aborted).toBe(true);
        expect((await fixture.runtime.supervisor.peek(run.runId))?.status).toBe('cancelled');
        expect(await fixture.checkpointer.load(run.runId)).toBeNull();
      });
    } finally {
      controller.abort();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    fixture.close();
    close = undefined;
    resetAgentRuntimeSingletonsForTest();
    const restarted = await createDurableFlowHarness(backup, []);
    close = restarted.close;
    expect((await restarted.runtime.supervisor.list()).runs).toMatchObject([
      { status: 'failed', errorIfAny: { errorCode: 'RUN_ABANDONED' } },
    ]);
    expect(restarted.getToolExecutions()).toEqual([]);
    expect(restarted.db.prepare('SELECT * FROM engine_checkpoints').all()).toEqual([]);
    expect(restarted.db.prepare('SELECT * FROM conversations').all()).toEqual([]);
  });
});
