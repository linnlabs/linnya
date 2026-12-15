import { canvasRendererIntegration } from './fixtures/canvasRendererIntegration';
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  canvasPluginMigrations,
  createCanvasBackendPlugin,
  createCanvasDocumentRuntime,
  readCanvasSnapshot,
} from '@plugin/canvas/backend-test-support';
import { randomUUID } from 'node:crypto';
import { DocumentHistoryListResponseSchema } from '@app/schemas';
import { createCanvasPlainTextDocument, encodeCanvasHistorySession, type CanvasAgentCommitResult } from '@plugin/canvas/shared';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema';
import { DOCUMENT_REFERENCE_SCHEMAS } from 'src/domains/document-references';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { ACTION_LEDGER_SCHEMAS } from 'src/domains/action-ledger/infrastructure/sqlite/actionLedger.schema';
import { createSqliteActionLedger } from 'src/domains/action-ledger';
import { createProjectLifecycle } from 'src/domains/projects';
import { CONVERSATION_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/event-store/conversation.schema';
import { createBackendRendererRequestRegistry } from 'src/app-hosts/linnya/adapters/backend-renderer-requests';
import { registerDocumentHistoryRequests } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerDocumentHistoryRequests';
import { registerPluginInvokeRequest } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerPluginInvokeRequest';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { platformBackendPlugin } from 'src/app-hosts/linnya/plugin-registry/builtin/platform.backend';
import {
  clearBackendRendererIntegrationPortForTesting,
  installBackendRendererIntegrationPort,
} from 'src/app-hosts/linnya/desktop-capabilities';
import {
  clearBackendPluginIpcHandlersForTest,
  registerBackendPluginIpcHandler,
} from 'src/plugin-sdk/backend/pluginIpcRuntime';
import { installPluginHostTestRuntime, resetPluginHostTestRuntime } from 'src/plugin-sdk/backend/testRuntime';

/**
 * 用户在画布界面里的改动进 Host 行动账本：走生产的 `plugin:invoke` 入口（注册表绑定用户身份 → Host 造插件事件 →
 * 画布 IPC → 画布提交事务 → 账本）。用户批准 Agent 待确认批次时执行者是用户、作者是发起它的运行，
 * 按那次运行的根运行和对话都能查到；账本写不进去时整批回滚，画布内容与待确认批次都保持原样。
 */
const ROOT_RUN = 'run_root';
const SUB_RUN = 'run_child';
const CONVERSATION = 'chat-canvas';
const VIEW = 'view';

let db: Database.Database;
let projectId: string;
let canvasId: string;
let plugin: ReturnType<typeof createCanvasBackendPlugin>;
let agentSide: ReturnType<typeof createCanvasDocumentRuntime>;
let next = 0;
const registry = () => {
  const value = createBackendRendererRequestRegistry();
  registerPluginInvokeRequest(value, () => db, async () => { throw new Error('画布提交不应触发领取撤销'); });
  registerDocumentHistoryRequests({ getDb: () => db }, value);
  return value;
};
let requests: ReturnType<typeof registry>;

beforeEach(() => {
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const ddl of [
    ...CORE_SCHEMAS, ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS, ...DOCUMENT_REFERENCE_SCHEMAS,
    ...CONVERSATION_SCHEMAS, ...ASSET_LEDGER_SCHEMAS, ...ACTION_LEDGER_SCHEMAS,
  ]) db.exec(ddl);
  const migrationDb = adaptPluginMigrationDatabase(db);
  for (const migration of canvasPluginMigrations) migration.up(migrationDb);
  installPluginHostTestRuntime({ installedPluginIds: ['platform', 'canvas'], enabledPluginIds: ['platform', 'canvas'] });
  installBackendRendererIntegrationPort(canvasRendererIntegration());
  backendPluginRegistry.register(platformBackendPlugin);
  plugin = createCanvasBackendPlugin();
  backendPluginRegistry.register(plugin, { allowPluginCli: true });
  // 与生产相同：插件按 Host 服务入口拿数据库，处理函数进插件 IPC 分发表。
  plugin.ipc?.register({ getServices: () => ({ databaseService: { getDb: () => db } }) }, registerBackendPluginIpcHandler);
  requests = registry();
  projectId = createProjectLifecycle(db).create({ name: '画布界面账本' });
  // Agent 的写入走它自己的历史入口；这里用独立运行态留下待确认批次，批准仍经界面请求。
  agentSide = createCanvasDocumentRuntime(db);
  canvasId = agentSide.create({ projectId, parentId: null, name: '板.canvas' });
  db.prepare('INSERT INTO conversations(conversation_id, created_at, last_event_at, project_id) VALUES (?, 1, 1, ?)').run(CONVERSATION, projectId);
  const run = db.prepare(`INSERT INTO runs(id, conversation_id, kind, status, parent_run_id, agent_spec_id, start_ts, metadata_json)
    VALUES (?, ?, ?, 'running', ?, ?, 1, '{}')`);
  run.run(ROOT_RUN, CONVERSATION, 'foreground', null, 'default');
  // 待确认批次由子运行留下：作者是子运行，按运行查询用的是根运行。
  run.run(SUB_RUN, CONVERSATION, 'subagent', ROOT_RUN, 'research_v1');
});

afterEach(async () => {
  // 工作区节点事件延到下一个宏任务再按最终状态确认，关库前先让它跑完。
  await new Promise(resolve => setTimeout(resolve, 0));
  agentSide.dispose();
  for (const effect of plugin.runtimeEffects ?? []) await effect.deactivate?.();
  clearBackendPluginIpcHandlersForTest();
  backendPluginRegistry.clear();
  resetPluginHostTestRuntime();
  clearBackendRendererIntegrationPortForTesting();
  db.close();
});

async function invoke(channel: string, payload: Record<string, unknown>) {
  const result = await requests.invoke(
    'plugin:invoke',
    [{ pluginId: 'canvas', channel, payload: { documentId: canvasId, ...payload } }],
    { rendererSessionId: 'window', signal: new AbortController().signal },
  );
  if (typeof result !== 'object' || result === null || !('success' in result)) throw new Error('unexpected plugin result');
  return result;
}

function addCards(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    op: 'addText', content: createCanvasPlainTextDocument(`卡 ${index}`), width: 240, height: 120,
  }));
}

function entries() {
  return db.prepare(`SELECT actor_kind, granularity, document_type, author_run_id, run_id, root_run_id, conversation_id,
    before_ref, after_ref, summary_json FROM action_ledger_entries ORDER BY id`).all();
}

function stageAgentDeletion(): Extract<CanvasAgentCommitResult, { kind: 'pending' }> {
  const elements = readCanvasSnapshot(db, canvasId).elements;
  const result = agentSide.editing.commitAgent({
    request: {
      documentId: canvasId, requestId: `agent-delete-${next++}`,
      operations: elements.map(element => ({ op: 'delete', id: element.id, baseRevision: element.revision })),
    },
    actor: { source: { kind: 'agent', conversationId: CONVERSATION, runId: SUB_RUN }, viewId: 'agent' },
    now: Date.now(),
  });
  if (result.kind !== 'pending') throw new Error('大范围删除应先等用户批准');
  return result;
}

describe('canvas edits from the Renderer in the action ledger', () => {
  it('records the user as executor for edits, undo and redo, so the project overview shows the user', async () => {
    await invoke('canvas:read', { viewId: VIEW });
    expect(await invoke('canvas:commit', { viewId: VIEW, requestId: 'add', operations: addCards(2) })).toMatchObject({ success: true });
    await invoke('canvas:undo', { viewId: VIEW, requestId: 'undo', direction: 'undo' });
    await invoke('canvas:undo', { viewId: VIEW, requestId: 'redo', direction: 'redo' });

    expect(entries()).toEqual([
      { actor_kind: 'user', granularity: 'fine', document_type: 'canvas', author_run_id: null, run_id: null, root_run_id: null,
        conversation_id: null, before_ref: '0', after_ref: '1', summary_json: '{"elements":2}' },
      expect.objectContaining({ actor_kind: 'user', before_ref: '1', after_ref: '2', summary_json: '{"elements":2}' }),
      expect.objectContaining({ actor_kind: 'user', before_ref: '2', after_ref: '3', summary_json: '{"elements":2}' }),
    ]);
    const [summary] = createSqliteActionLedger(db).summarizeProjectDocuments(projectId);
    expect(summary).toMatchObject({ documentId: canvasId, last: { actorKind: 'user' } });
  });

  it('records a history restore once with its actual revisions and rolls back if the ledger fails', async () => {
    await invoke('canvas:read', { viewId: VIEW });
    const currentId = async () => {
      const list = DocumentHistoryListResponseSchema.parse(await requests.invoke('document-history:list', [{ documentId: canvasId }]));
      if (!list.success) throw new Error(list.code);
      return list.recent[0].versionId;
    };
    const targetId = await currentId();
    await invoke('canvas:commit', { viewId: VIEW, requestId: 'add', operations: addCards(1) });
    const beforeId = await currentId();
    const request = { documentId: canvasId, versionId: targetId, expectedCurrentVersionId: beforeId,
      clientSessionId: encodeCanvasHistorySession(VIEW, randomUUID()) };
    const restore = () => requests.invoke('document-history:restore', [request]);

    db.exec("CREATE TRIGGER ledger_down BEFORE INSERT ON action_ledger_entries BEGIN SELECT RAISE(ABORT, 'ledger down'); END");
    expect(await restore()).toEqual({ success: false, code: 'restore_failed' });
    expect(await currentId()).toBe(beforeId);
    expect(readCanvasSnapshot(db, canvasId).elements).toHaveLength(1);
    expect(entries()).toHaveLength(1);
    db.exec('DROP TRIGGER ledger_down');

    expect(await restore()).toMatchObject({ success: true });
    const afterId = await currentId();
    expect(afterId).not.toBe(beforeId);
    expect(readCanvasSnapshot(db, canvasId).elements).toHaveLength(0);
    expect(await restore()).toMatchObject({ success: true });
    const stale = { ...request, clientSessionId: encodeCanvasHistorySession(VIEW, randomUUID()) };
    expect(await requests.invoke('document-history:restore', [stale])).toEqual({ success: false, code: 'version_conflict' });
    expect(await requests.invoke('document-history:restore', [{ ...stale, versionId: afterId, expectedCurrentVersionId: afterId }])).toMatchObject({ success: true });
    expect(entries()).toHaveLength(2);
    expect(entries()[1]).toMatchObject({ actor_kind: 'user', granularity: 'fine', document_type: 'canvas', before_ref: beforeId, after_ref: afterId });
  });

  it('records an approved Agent batch as executed by the user and authored by the run that staged it', async () => {
    await invoke('canvas:read', { viewId: VIEW });
    await invoke('canvas:commit', { viewId: VIEW, requestId: 'add', operations: addCards(20) });
    const pending = stageAgentDeletion();
    // 批次留下时没有落地，不入账。
    expect(entries()).toHaveLength(1);

    const approved = await invoke('canvas:approval', {
      viewId: VIEW, requestId: 'approve', pendingId: pending.approval.id, decision: 'allow',
    });
    expect(approved).toMatchObject({ success: true, data: { kind: 'committed' } });
    expect(readCanvasSnapshot(db, canvasId).elements).toHaveLength(0);
    expect(entries()[1]).toMatchObject({
      actor_kind: 'user', granularity: 'fine', author_run_id: SUB_RUN, run_id: null,
      root_run_id: ROOT_RUN, conversation_id: CONVERSATION, summary_json: '{"elements":20}',
    });

    const ledger = createSqliteActionLedger(db);
    // 按那次请求的根运行查：列出画布，执行者是用户，与用户自己的编辑分开。
    expect(ledger.listDocumentChanges({ projectId, rootRunId: ROOT_RUN, limit: 10 }).changes).toEqual([
      expect.objectContaining({ documentId: canvasId, actorKind: 'user', runId: null, rootRunId: ROOT_RUN, conversationId: CONVERSATION }),
    ]);
    expect(ledger.listDocumentChanges({ projectId, limit: 10 }).changes.map(change => change.rootRunId)).toEqual([ROOT_RUN, null]);
    expect(ledger.countDocumentsByConversation(projectId).get(CONVERSATION)).toBe(1);
  });

  it('rolls back the user edit and the approval together with a failed ledger write', async () => {
    await invoke('canvas:read', { viewId: VIEW });
    await invoke('canvas:commit', { viewId: VIEW, requestId: 'add', operations: addCards(20) });
    const pending = stageAgentDeletion();
    const before = readCanvasSnapshot(db, canvasId);
    db.exec(`CREATE TRIGGER ledger_down BEFORE INSERT ON action_ledger_entries
      BEGIN SELECT RAISE(ABORT, 'ledger down'); END`);

    expect(await invoke('canvas:commit', { viewId: VIEW, requestId: 'more', operations: addCards(1) }))
      .toMatchObject({ success: false });
    expect(await invoke('canvas:approval', {
      viewId: VIEW, requestId: 'approve', pendingId: pending.approval.id, decision: 'allow',
    })).toMatchObject({ success: false });

    expect(readCanvasSnapshot(db, canvasId)).toEqual(before);
    expect(entries()).toHaveLength(1);
    // 待确认批次仍在，修好之后可以再批准。
    db.exec('DROP TRIGGER ledger_down');
    expect(await invoke('canvas:approval', {
      viewId: VIEW, requestId: 'approve-again', pendingId: pending.approval.id, decision: 'allow',
    })).toMatchObject({ success: true, data: { kind: 'committed' } });
    expect(entries()).toHaveLength(2);
  });
});
