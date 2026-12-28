import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ScriptedInferenceScript, ScriptedLlmCall } from '@linnlabs/linnkit/testkit';
import {
  DEFAULT_PROMPT_KEY,
  DocumentCommentAgentRunsResponseSchema,
  type DocumentCommentAgentRun,
  type DocumentCommentAgentRunsStartRequest,
  type DocumentCommentAuthor,
  type DocumentCommentCommand,
  type DocumentCommentThread,
  type WorkspaceMutationEvent,
} from '@app/schemas';
import { createCommandApprovalHost } from 'src/app-hosts/linnya/adapters/commands/approval-host';
import { createDurableFlowHarness } from 'src/app-hosts/linnya/adapters/flow/__test-helpers__/createDurableFlowHarness';
import { createForegroundAgentRunActivity } from 'src/app-hosts/linnya/adapters/flow/interactive-run/orchestration/foregroundAgentRunActivity';
import { createSqliteUiMessagesReader } from 'src/app-hosts/linnya/adapters/persistence/event-store/ui-projection/sqliteUiMessagesReader';
import { subscribeRunActivity } from 'src/app-hosts/linnya/adapters/persistence/run-activity-signal';
import { createConversationActivityPorts } from 'src/app-hosts/linnya/adapters/persistence/run-registry';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import { createBackendRendererRequestRegistry } from 'src/app-hosts/linnya/adapters/backend-renderer-requests';
import { registerCommentAgentRunRequests } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerCommentAgentRunRequests';
import { createWorkspaceDocumentCommentOperations } from 'src/app-hosts/linnya/adapters/document-comments/createWorkspaceDocumentCommentOperations';
import { createProjectLifecycle } from 'src/domains/projects';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { HistoryService } from 'src/features/conversation/history/history.service';
import { observeWorkspaceMutations } from 'src/features/workspace/functions/observeWorkspaceMutations';
import { createWorkspaceCommentAgentRuns } from '../createWorkspaceCommentAgentRuns';

export const MODEL_ID = 'scripted-test-model';
const USER: DocumentCommentAuthor = { kind: 'user' };

/** 模型停在这里等测试放行，就是“运行还没结束”。运行被停止时一起断开，与真实的模型请求一样。 */
export function createGate() {
  let open = () => {};
  const opened = new Promise<void>(resolve => { open = resolve; });
  const wait = ({ request: { signal } }: ScriptedLlmCall) => new Promise<void>((resolve, reject) => {
    void opened.then(resolve);
    signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
  return { wait, open: () => open() };
}

/**
 * 真 SQLite、真 Flow、真评论存储；只替换模型。`restart` 换一份脚本重新打开同一个数据库，相当于重启应用。
 */
export async function createCommentAgentRunHost(initialScript: ScriptedInferenceScript) {
  const directory = mkdtempSync(join(tmpdir(), 'linnya-comment-agent-runs-'));
  const events: WorkspaceMutationEvent[] = [];

  async function open(script: ScriptedInferenceScript) {
    const harness = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), script);
    const { db } = harness;
    const mutations = observeWorkspaceMutations(event => { events.push(event); });
    const publisher = { publish: mutations.publish };
    const approvals = createCommandApprovalHost();
    approvals.setControlEndpointAvailable(true);
    const history = new HistoryService(harness.eventStore, createSqliteUiMessagesReader(db),
      { requestDeletion: async id => harness.eventStore.deleteConversation(id) },
      { readPendingConversationIds: async () => new Set(), retryPending: async () => { throw new Error('Unexpected cleanup'); } },
      async () => null);
    const runs = createWorkspaceCommentAgentRuns({
      databaseService: harness.database, publisher, conversations: history,
      flow: { start: request => harness.flow.nextDetached(request),
        stop: (runId, conversationId, reason) => harness.flow.cancelRun(runId, conversationId, reason) },
      activity: createConversationActivityPorts(db, approvals),
      modelAvailable: id => id === MODEL_ID,
    });
    // 与 routes 的接线相同：运行、审批、文档与评论三路信号。
    const connect = () => runs.connect(listener => {
      const subscriptions = [subscribeRunActivity(db, listener), approvals.subscribe(listener), mutations.subscribe(event => {
        if (event.type === 'workspace.document.updated' || event.type === 'workspace.comments.updated') listener();
      })];
      return () => { for (const unsubscribe of subscriptions) unsubscribe(); };
    });
    const registry = createBackendRendererRequestRegistry();
    registerCommentAgentRunRequests(runs, registry);
    return { harness, db, publisher, approvals, history, runs, connect, registry,
      comments: createWorkspaceDocumentCommentOperations({ databaseService: harness.database, publisher }) };
  }

  let app = await open(initialScript);
  app.connect();
  const projectId = createProjectLifecycle(app.db).create({ name: '项目' });
  const invoke = async (channel: 'list' | 'start' | 'stop', request: unknown) =>
    DocumentCommentAgentRunsResponseSchema.parse(await app.registry.invoke(`document-comments:agent-runs:${channel}`, [request]));

  return {
    projectId,
    events,
    app: () => app,
    createMarkdown(name: string, paragraphs: Readonly<Record<string, string>>): string {
      const documentId = new WorkspaceService(app.db).createDocument(projectId, name, null, 'document');
      createMarkdownDocumentStore(app.db).createDocument(documentId, { type: 'doc',
        content: Object.entries(paragraphs).map(([id, text]) => ({ type: 'rootBlock', attrs: { id, annotations: [] },
          content: [{ type: 'baseBlock', attrs: { id: `${id}-inner` }, content: [{ type: 'text', text }] }] })) });
      return documentId;
    },
    createDocument: (name: string, docType: string) => new WorkspaceService(app.db).createDocument(projectId, name, null, docType),
    async apply(documentId: string, command: DocumentCommentCommand, author: DocumentCommentAuthor = USER) {
      const result = await app.comments.apply(documentId, command, author);
      if (!result.success) throw new Error(`apply failed: ${result.code}`);
    },
    async threads(documentId: string): Promise<readonly DocumentCommentThread[]> {
      const result = await app.comments.list(documentId);
      if (!result.success) throw new Error(`list failed: ${result.code}`);
      return result.threads;
    },
    invoke,
    handOver: (documentId: string, threadIds: string[], options: Partial<DocumentCommentAgentRunsStartRequest> = {}) =>
      invoke('start', { documentId, threadIds, agentId: DEFAULT_PROMPT_KEY, modelId: MODEL_ID, reasoningEffort: null,
        message: threadIds.length > 1 ? '处理这些评论' : null, ...options }),
    async runs(documentId: string): Promise<readonly DocumentCommentAgentRun[]> {
      const result = await invoke('list', { documentId });
      if (!result.success) throw new Error(`runs failed: ${result.code}`);
      return result.runs;
    },
    /** 用户在对话列表里看到的：最近建的在前。 */
    async conversations() {
      return (await app.history.listConversations({ projectId, limit: 20 })).conversations;
    },
    runStatuses: () => app.db.prepare<[], { status: string }>('SELECT status FROM runs ORDER BY start_ts, rowid').all().map(row => row.status),
    /** 用户确认退出后应用先做的事：把正在执行的都暂停下来。 */
    async pauseForExit() {
      await createForegroundAgentRunActivity({
        supervisor: app.harness.runtime.supervisor, flow: app.harness.flow, readConversationTitle: async () => null,
      }).pauseAll();
    },
    /** 停下监听但不停运行：应用正在退出，运行恰好在这段时间里完成。 */
    quit: () => app.runs.disconnect(),
    async restart(script: ScriptedInferenceScript) {
      await app.runs.disconnect();
      app.harness.close();
      resetAgentRuntimeSingletonsForTest();
      app = await open(script);
      app.connect();
    },
    async dispose() {
      await app.runs.disconnect();
      app.harness.close();
      resetAgentRuntimeSingletonsForTest();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

export type CommentAgentRunHost = Awaited<ReturnType<typeof createCommentAgentRunHost>>;
