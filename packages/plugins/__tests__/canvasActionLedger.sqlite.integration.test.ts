import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canvasPluginMigrations,
  createCanvasBackendPlugin,
  createCanvasDocumentRuntime,
  createCanvasPluginCli,
  executeCanvasCliCommand,
  formatCanvasCliInputError,
  type CanvasCliServices,
} from '@plugin/canvas/backend-test-support';
import { CANVAS_DOCUMENT_TYPE } from '@plugin/canvas/shared';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema';
import { DOCUMENT_REFERENCE_SCHEMAS } from 'src/domains/document-references';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { ACTION_LEDGER_SCHEMAS } from 'src/domains/action-ledger/infrastructure/sqlite/actionLedger.schema';
import { createSqliteActionLedger, readStoredCommandActor, withActionActor } from 'src/domains/action-ledger';
import { createCommandRunPermissionSnapshot } from 'src/domains/commands/features/permission-settings';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { createProjectLifecycle } from 'src/domains/projects';
import { CONVERSATION_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/event-store/conversation.schema';
import { createRunExternalSenderReader } from 'src/app-hosts/linnya/adapters/persistence/run-registry';
import {
  invokePluginCliContribution,
  type PluginCliInvocationDependencies,
} from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';
import { createPluginCliToolRuntime } from 'src/app-hosts/linnya/application/plugin-cli-tool';
import {
  activateDesiredBackendPluginClis,
  clearBackendPluginClisForTests,
} from 'src/app-hosts/linnya/plugin-registry/pluginCliInvocationRuntime';
import { backendPluginRegistry, type BackendPluginCliRegistration } from 'src/app-hosts/linnya/plugin-registry/registry';
import { platformBackendPlugin } from 'src/app-hosts/linnya/plugin-registry/builtin/platform.backend';
import {
  clearBackendRendererIntegrationPortForTesting,
  installBackendRendererIntegrationPort,
} from 'src/app-hosts/linnya/desktop-capabilities';
import { installPluginHostTestRuntime, resetPluginHostTestRuntime } from 'src/plugin-sdk/backend/testRuntime';
import { PluginCliTool } from 'src/tools/commands/plugin_cli';
import type { ToolContext } from 'src/tools/types';

/**
 * 画布经命令行的改动进 Host 行动账本：外部 Agent 用 `linnya tools call plugin_cli` 改画布记为“外部入口 + 运行”，
 * 项目概览据此显示“Claude Code · CLI”；Linnya 自己的 Agent 在 Shell 里改画布记为它的运行。
 * 走真实链路：plugin_cli 工具 → 工具运行时 → 共用执行规则 → 画布命令 → 账本；只有排版测量换成固定高度。
 */
const CLI_RUN = 'run_canvas_cli';
const SHELL_RUN = 'run_canvas_shell';
const CLI_CONVERSATION = 'chat-cli';
const SHELL_CONVERSATION = 'chat-shell';

let db: Database.Database;
let runtime: ReturnType<typeof createCanvasDocumentRuntime>;
let projectId: string;
let canvasId: string;
let canvasCli: BackendPluginCliRegistration;
const roots: string[] = [];

beforeEach(() => {
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const ddl of [
    ...CORE_SCHEMAS, ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS, ...DOCUMENT_REFERENCE_SCHEMAS,
    ...CONVERSATION_SCHEMAS, ...ASSET_LEDGER_SCHEMAS, ...ACTION_LEDGER_SCHEMAS,
  ]) db.exec(ddl);
  for (const migration of canvasPluginMigrations) migration.up(db);
  installPluginHostTestRuntime({ installedPluginIds: ['platform', 'canvas'], enabledPluginIds: ['platform', 'canvas'] });
  backendPluginRegistry.register(platformBackendPlugin);
  backendPluginRegistry.register(createCanvasBackendPlugin(), { allowPluginCli: true });
  installBackendRendererIntegrationPort({
    publishTranscriptionProgress: vi.fn(), publishWorkspaceMutation: vi.fn(), publishPluginRendererPush: vi.fn(),
    publishTodosChanged: vi.fn(), publishModelsChanged: vi.fn(), publishConversationActivityChanged: vi.fn(),
    publishPluginsChanged: vi.fn(),
  });
  projectId = createProjectLifecycle(db).create({ name: '画布账本' });
  runtime = createCanvasDocumentRuntime(db);
  canvasId = runtime.create({ projectId, parentId: null, name: '板.canvas' });
  const conversation = db.prepare('INSERT INTO conversations(conversation_id, created_at, last_event_at, project_id) VALUES (?, 1, 1, ?)');
  const run = db.prepare(`INSERT INTO runs(id, conversation_id, kind, status, agent_spec_id, start_ts, metadata_json)
    VALUES (?, ?, 'foreground', 'running', ?, 1, ?)`);
  conversation.run(CLI_CONVERSATION, projectId);
  conversation.run(SHELL_CONVERSATION, projectId);
  // 外部命令行的无模型运行：登记时冻结了调用方自报的名称；Shell 里是 Linnya 默认 Agent 的运行。
  run.run(CLI_RUN, CLI_CONVERSATION, null, JSON.stringify({ externalSender: { entry: 'linnya_cli', name: 'Claude Code' } }));
  run.run(SHELL_RUN, SHELL_CONVERSATION, 'default', '{}');
  // 测量与布局在 worker 里，这里只给固定高度；提交、组、账本都是真实实现。
  const services: CanvasCliServices = {
    runtimeFor: () => runtime,
    referencesFor: () => runtime.references,
    capabilities: {
      computation: { async check() { throw new Error('not used'); }, async layout() { throw new Error('not used'); }, async dispose() {} } as never,
      measurement: {
        async measureBatch(request) { return request.cards.map(card => ({ ref: card.ref, width: card.width, height: 120 })); },
        async measure(request) { return { width: request.width, height: 120 }; },
      },
      rendering: { async render() { throw new Error('not used'); } },
    },
  };
  canvasCli = {
    pluginId: 'canvas',
    cli: createCanvasPluginCli(
      (command, execution, directory) => executeCanvasCliCommand(command, execution, directory, services),
      formatCanvasCliInputError,
    ),
  };
  activateDesiredBackendPluginClis([canvasCli]);
});

afterEach(async () => {
  runtime.dispose();
  await clearBackendPluginClisForTests();
  await new Promise(resolve => setTimeout(resolve, 0));
  backendPluginRegistry.clear();
  resetPluginHostTestRuntime();
  clearBackendRendererIntegrationPortForTesting();
  db.close();
  await Promise.all(roots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

async function conversationRoot(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'canvas-action-ledger-'));
  roots.push(root);
  return root;
}

/** 与生产组合根相同的依赖：真实账本、按运行记录得出 Shell 里的执行者。 */
function dependencies(): PluginCliInvocationDependencies {
  return {
    resolveCli: pluginId => (pluginId === 'canvas' ? canvasCli : undefined),
    internalDataContext: Object.freeze({ databaseService: Object.freeze({ getDb: () => db }) }),
    readConversationProjectId: async () => projectId,
    actionLedger: {
      actorForRun: (agentRunId, conversationId) => readStoredCommandActor(db, agentRunId, conversationId),
      record: (actor, entry) => createSqliteActionLedger(db).recorderFor(actor, 'fine').record(entry),
    },
    createInvocationId: () => 'invocation',
  };
}

/** 外部 Agent 经 `linnya tools call plugin_cli` 调画布：控制桥入口绑定 external，这次调用是入口接纳的原始 Host 工具调用。 */
async function callFromExternalCli(argv: readonly string[], inputFiles: readonly { name: string; text: string }[] = []) {
  const root = await conversationRoot();
  const toolRuntime = createPluginCliToolRuntime({
    dependencies: dependencies(),
    conversationAdmission: {
      async withAdmission(_request, admitted) {
        return admitted({ identity: deriveConversationWorkDirectoryIdentity(CLI_CONVERSATION), absolutePath: root, status: 'existing' });
      },
    },
    readExternalSender: createRunExternalSenderReader(db),
    diagnostics: { recordUnexpectedFailure: ({ error }) => { throw error; } },
  });
  const toolCallId = ToolCallIdSchema.parse('call_canvas_cli');
  const context: ToolContext = {
    conversationId: CLI_CONVERSATION,
    runId: RunIdSchema.parse(CLI_RUN),
    parentToolCallId: toolCallId,
    authorizedHostToolCall: { toolName: 'plugin_cli', toolCallId, resultReceiver: 'host_caller' },
    commandRunPermission: {
      status: 'available',
      snapshot: createCommandRunPermissionSnapshot({
        settings: {
          schema_version: 1, kind: 'command_permission_settings', revision: 1, permission_level: 'standard',
          internal_data_access: 'allowed', external_command_approval: 'user_only', gui_control: 'denied',
          local_ipc_control: 'denied', process_lifecycle: 'terminate_with_run',
        },
        rootAgentRunId: CommandAgentRunIdSchema.parse(CLI_RUN),
        capturedAtMs: 1,
      }),
    },
    pluginCliToolRuntime: toolRuntime,
  };
  return withActionActor({ kind: 'external' }, () => new PluginCliTool().run(
    { plugin_id: 'canvas', argv, ...(inputFiles.length ? { input_files: inputFiles } : {}) },
    context,
  ));
}

/** Linnya 自己的 Agent 在 Shell 里运行 `linnya canvas`：桥只给 Host 冻结的运行编号，不带执行者。 */
async function callFromShell(argv: readonly string[], files: Record<string, string>) {
  const root = await conversationRoot();
  for (const [name, text] of Object.entries(files)) await fsp.writeFile(path.join(root, name), text);
  return invokePluginCliContribution({
    target: { kind: 'plugin', pluginId: 'canvas' },
    argv,
    scope: {
      conversationId: SHELL_CONVERSATION,
      agentRunId: SHELL_RUN,
      conversationRoot: root,
      invocationIdPrefix: 'shell_execution',
      permission: { internalDataAccess: 'allowed', effectiveLevel: 'standard' },
      permissionSubject: 'this Shell execution',
      hostInference: { status: 'available' },
      signals: [],
    },
    dependencies: dependencies(),
  });
}

const addCards = (...texts: string[]) => JSON.stringify(texts.map(text => ({ op: 'add', text })));
const changesOf = (rootRunId: string) =>
  createSqliteActionLedger(db).listDocumentChanges({ projectId, rootRunId, limit: 10 }).changes;

describe('画布经命令行的改动进行动账本', () => {
  it('外部 Agent 改画布记为外部入口加运行，带调用方名称；重试与试运行不多记', async () => {
    const apply = ['apply', 'workspace:/板.canvas', '--ops-file', 'conversation:/inputs/ops.json', '--request-id', 'r1'];
    await callFromExternalCli(apply, [{ name: 'ops.json', text: addCards('房租上限', '押金') }]);

    // 项目概览的“最近修改”：外部入口，名称是运行登记时冻结的 Claude Code。
    expect(createSqliteActionLedger(db).summarizeProjectDocuments(projectId, [canvasId])).toEqual([
      expect.objectContaining({
        documentId: canvasId,
        last: expect.objectContaining({ actorKind: 'external', externalExecutor: 'Claude Code' }),
      }),
    ]);
    // 按运行查改动能列出这张画布，是画布自己在提交事务里记的细账。
    expect(changesOf(CLI_RUN)).toEqual([expect.objectContaining({
      documentId: canvasId,
      documentType: CANVAS_DOCUMENT_TYPE,
      actorKind: 'external',
      conversationId: CLI_CONVERSATION,
      externalExecutor: 'Claude Code',
      actions: ['update'],
      granularity: 'fine',
      entryCount: 1,
    })]);

    // 同一 request-id 重试命中原回执，试运行不写入：账本都不再多一条。
    await callFromExternalCli(apply, [{ name: 'ops.json', text: addCards('房租上限', '押金') }]);
    await callFromExternalCli(
      ['apply', 'workspace:/板.canvas', '--ops-file', 'conversation:/inputs/ops.json', '--request-id', 'r2', '--dry-run'],
      [{ name: 'ops.json', text: addCards('只是预览') }],
    );
    // 只读命令不拿登记口，读画布不会被记成改动。
    await callFromExternalCli(['read', 'workspace:/板.canvas']);
    expect(changesOf(CLI_RUN)).toEqual([expect.objectContaining({ entryCount: 1 })]);
    expect(runtime.read(canvasId).elements).toHaveLength(2);
  });

  it('Linnya Agent 在 Shell 里改画布记为它的运行', async () => {
    const result = await callFromShell(
      ['apply', 'workspace:/板.canvas', '--ops-file', 'ops.json', '--request-id', 's1'],
      { 'ops.json': addCards('通勤时间') },
    );
    expect(result.exitCode, result.stdout).toBe(0);
    expect(changesOf(SHELL_RUN)).toEqual([expect.objectContaining({
      documentId: canvasId,
      actorKind: 'run',
      agentId: 'default',
      conversationId: SHELL_CONVERSATION,
      externalExecutor: null,
      granularity: 'fine',
    })]);
  });

  it('账本写不进去时整批画布改动一起回滚，不会留下没人认领的改动', async () => {
    db.exec('DROP TABLE action_ledger_entries');
    const result = await callFromShell(
      ['apply', 'workspace:/板.canvas', '--ops-file', 'ops.json', '--request-id', 's1'],
      { 'ops.json': addCards('写不进账本') },
    );
    expect(result.exitCode).not.toBe(0);
    expect(runtime.read(canvasId).elements).toHaveLength(0);
  });
});
