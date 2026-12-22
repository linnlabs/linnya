import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { ScriptedInferenceScript, ScriptedLlmTurn } from '@linnlabs/linnkit/testkit';
import type { BaseTool } from 'src/tools/types';
import { createConversationFlowRouter } from '../flow.router';
import { createDurableFlowHarness } from './createDurableFlowHarness';

/** 模型停在首个输出之前；放行后仍会继续产出，用来暴露“旧的一次没有真正停下”。 */
export function heldTurn(output: Pick<ScriptedLlmTurn, 'contentChunks' | 'toolCalls'>) {
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  let enter!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  let signal: AbortSignal | undefined;
  const turn: ScriptedLlmTurn = {
    ...output,
    assertCall: async ({ request }) => {
      signal = request.signal;
      enter();
      await Promise.race([
        released,
        new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true })),
      ]);
    },
  };
  return { turn, entered, release: () => release(), isAborted: () => signal?.aborted === true };
}

/** 真实 HTTP、Flow 与 SQLite，只替换上游模型。前端编排经它验证“取消”有没有真正到达后台。 */
export async function startConversationHttpHost(
  script: ScriptedInferenceScript,
  tools: BaseTool[] = [],
) {
  const directory = mkdtempSync(join(tmpdir(), 'linnya-conversation-host-'));
  const fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), script, tools);
  fixture.db.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, 1, 1)').run('project-1', '项目');
  const cancelledRunIds: string[] = [];
  let failCancellation = false;
  const app = express();
  app.post('/api/v1/conversation/runs/:runId/cancel', (req, res, next) => {
    cancelledRunIds.push(req.params.runId);
    if (failCancellation) res.status(503).json({ success: false, error: 'host unavailable' });
    else next();
  });
  app.use('/api/v1/conversation', createConversationFlowRouter(fixture.flow));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing HTTP port');

  return {
    fixture,
    baseUrl: `http://127.0.0.1:${address.port}`,
    /** 收到过的取消命令，按先后列出运行编号。 */
    cancelledRunIds,
    /** 让取消命令在 HTTP 层失败，模拟后台暂时不可达。 */
    failCancellation(value: boolean) { failCancellation = value; },
    /** 按开始先后列出对话的运行终态。 */
    async rootRuns(conversationId: string): Promise<string[]> {
      return (await fixture.runtime.supervisor.findByConversation(conversationId))
        .filter(run => run.parentRunId === undefined)
        .sort((left, right) => left.startedAt - right.startedAt)
        .map(run => run.status);
    },
    async savedAnswers(conversationId: string): Promise<string[]> {
      const { events } = await fixture.eventStore.readEvents(conversationId, { limit: 100 });
      // 子运行各自也有 final_answer，这里只看用户在对话里读到的回答。
      return events.flatMap(event => (
        event.type === 'final_answer' && event.lane === 'foreground' ? [event.content] : []
      ));
    },
    async close(): Promise<void> {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      fixture.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
