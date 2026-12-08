import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import { DocumentHistoryListResponseSchema, type DocumentVersionSummary } from '@app/schemas';
import { createBackendRendererRequestRegistry } from 'src/app-hosts/linnya/adapters/backend-renderer-requests';
import { createRendererDocumentChangeRecorder } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/createPluginRendererEvent';
import { registerDocumentHistoryRequests } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerDocumentHistoryRequests';
import type { BackendPluginDocumentChangeRecorder } from '@linnya/plugin-host-contract/backend/documentChange';
import { withActionActor } from 'src/domains/action-ledger';
import { attachCitationSourceResolver } from 'src/domains/citation';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
} from 'src/plugin-sdk/backend/documentTypeBackendHook';
import type { ToolContext } from 'src/tools/types';
import { WriteFileTool } from 'src/tools/workspace/write_file/WriteFileTool';

/**
 * 有版本历史的插件文档：每次提交在自己的“事务”里登记细账，版本引用是自己的版本身份。
 * 与 Slides 同一种接法，换成内存版本表，只验证 Host 这一侧的链路。
 */
const docType = 'versioned_fixture';
let database: DatabaseService;
let workspace: WorkspaceService;
let projectId: string;
let versions: DocumentVersionSummary[];
let now: number;

beforeEach(() => {
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => (now += 10));
  database = new DatabaseService(':memory:');
  database.initialize();
  workspace = new WorkspaceService(database.getDb());
  projectId = createProjectLifecycle(database.getDb()).create({ name: 'History' });
  database.getDb().prepare(
    'INSERT INTO conversations (conversation_id, title, project_id, created_at, last_event_at) VALUES (?, ?, ?, 1, 1)',
  ).run('conv', '储能报告初稿', projectId);
  versions = [];
  registerDocumentTypeBackendHook({
    docType,
    displayName: 'Versioned fixture',
    fileExtension: '.versioned',
    isEnabled: () => true,
    createDocument: async ({ projectId: target, parentId, name, recordDocumentChange }) => {
      const documentId = workspace.createDocument(target, name, parentId, docType);
      commit(documentId, 'create', recordDocumentChange);
      return { documentId };
    },
    writeDocument: async ({ documentId, recordDocumentChange }) => {
      commit(documentId, 'update', recordDocumentChange);
      return {};
    },
    history: {
      list: () => versions,
      restore: () => { throw new Error('not used'); },
    },
  });
});

afterEach(async () => {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  unregisterDocumentTypeBackendHook(docType);
  database.close();
  vi.restoreAllMocks();
});

/** 插件提交一版：在同一处登记细账，版本引用是新版本身份。 */
function commit(
  documentId: string,
  action: 'create' | 'update',
  record: BackendPluginDocumentChangeRecorder | undefined,
): void {
  const versionId = `v${versions.length + 1}`;
  versions = [
    { versionId, order: versions.length + 1, createdAt: Date.now(), isCurrent: true },
    ...versions.map(version => ({ ...version, isCurrent: false })),
  ];
  record?.({ documentId, documentType: docType, action, afterRef: versionId });
}

function context(run: { readonly runId: string; readonly callId: string } | null): ToolContext {
  const value: ToolContext = {
    databaseService: database,
    workspaceService: workspace,
    workspaceProjectId: projectId,
    ...(run
      ? {
          conversationId: 'conv',
          parentToolCallId: ToolCallIdSchema.parse(run.callId),
          runId: RunIdSchema.parse(run.runId),
          rootRunId: run.runId,
        }
      : {}),
  };
  attachCitationSourceResolver(value, { resolveSources: async () => [], resolveSourcesByUrl: async () => [] });
  return value;
}

function insertRun(runId: string, agentSpecId: string | null, metadata?: object): void {
  database.getDb().prepare(
    "INSERT INTO runs (id, conversation_id, kind, status, start_ts, agent_spec_id, metadata_json) VALUES (?, 'conv', 'root', 'completed', 1, ?, ?)",
  ).run(runId, agentSpecId, metadata ? JSON.stringify(metadata) : null);
}

const write = (content: string, ctx: ToolContext) =>
  new WriteFileTool().run({ locator: 'workspace:/报告.versioned', content }, ctx);

describe('文档历史里每一版是谁改的', () => {
  it('Agent 新建与改写、外部 Agent 经命令行、用户各自对上自己的版本；插件登记过细账就不再补粗账', async () => {
    insertRun('run-agent', 'research_v1');
    insertRun('cli-claude', null, { lane: 'foreground', externalSender: { entry: 'linnya_cli', name: 'Claude Code' } });

    await write('v1', context({ runId: 'run-agent', callId: 'c1' }));
    await write('v2', context({ runId: 'run-agent', callId: 'c2' }));
    const cli = context({ runId: 'cli-claude', callId: 'h1' });
    cli.authorizedHostToolCall = { toolName: 'write_file', toolCallId: ToolCallIdSchema.parse('h1') };
    await withActionActor({ kind: 'external' }, () => write('v3', cli));
    const [document] = workspace.getChildNodes(null, projectId);
    if (!document) throw new Error('Expected the created document');
    // 用户在插件界面里手动改：与 Slides 人工编辑同一条路，登记口来自界面请求的入口身份。
    withActionActor({ kind: 'user' }, () =>
      commit(document.id, 'update', createRendererDocumentChangeRecorder(() => database.getDb())));
    // 早于账本的版本：插件有，账本没有。
    versions = [...versions, { versionId: 'v0', order: 1, createdAt: 1, isCurrent: false }]
      .map((version, index, all) => ({ ...version, order: all.length - index }));

    const granularities = database.getDb()
      .prepare('SELECT granularity FROM action_ledger_entries ORDER BY id').pluck().all();
    expect(granularities).toEqual(['fine', 'fine', 'fine', 'fine']);

    const registry = createBackendRendererRequestRegistry();
    registerDocumentHistoryRequests(database, registry);
    const listed = DocumentHistoryListResponseSchema.parse(
      await registry.invoke('document-history:list', [{ documentId: document.id }]),
    );
    if (!listed.success) throw new Error(`history list failed: ${listed.code}`);
    const authors = Object.fromEntries(listed.recent.map(row => [row.versionId, row.author ?? null]));
    expect(authors).toEqual({
      v4: { actor: 'user', pluginId: null, agentId: null, rootAgent: null, externalExecutor: null, conversationTitle: null },
      // 经命令行的改动落在工具会话里，不给对话标题。
      v3: { actor: 'external', pluginId: null, agentId: null, rootAgent: null, externalExecutor: 'Claude Code', conversationTitle: null },
      v2: { actor: 'run', pluginId: null, agentId: 'research_v1', rootAgent: null, externalExecutor: null, conversationTitle: '储能报告初稿' },
      v1: { actor: 'run', pluginId: null, agentId: 'research_v1', rootAgent: null, externalExecutor: null, conversationTitle: '储能报告初稿' },
      v0: null,
    });
  });
});
