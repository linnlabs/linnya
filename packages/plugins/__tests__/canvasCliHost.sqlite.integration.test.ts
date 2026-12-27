import { canvasRendererIntegration } from './fixtures/canvasRendererIntegration';
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import sharp from 'sharp';
import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import { LINNYA_COMMAND_TOOL_NAME } from '@app/schemas';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { createConversationFileInputSession } from 'src/app-hosts/linnya/adapters/plugin-file-input';
import {
  invokePluginCliContribution,
  PluginCliBridgeFailure,
  type PluginCliInvocationDependencies,
  type PluginCliInvocationScope,
} from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';
import { createLinnyaCommandRuntime } from 'src/app-hosts/linnya/application/linnya-command';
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
import { createDocumentImageAssetRuntime } from 'src/plugin-sdk/backend/documentImageAsset';
import { installRuntimePathRoots } from 'src/shared/runtime-paths';
import { ensureManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import { LinnyaCommandTool } from 'src/tools/commands/linnya_command';
import type { ToolContext } from 'src/tools/types';

/**
 * 画布命令经 Host 执行的两件事：权限按命令实际做的事申报（写画布表、读会话文件、写截图），输入文件经 Host 暂存读取；
 * 改动进 Host 行动账本：外部 Agent 在终端里运行 `linnya canvas …` 改画布记为“外部入口 + 运行”，
 * 项目概览据此显示“Claude Code · CLI”；Linnya 自己的 Agent 在 Shell 里运行同一行命令记为它的运行。
 * 走真实链路：命令工具 → 命令运行时 → 共用执行规则 → 画布命令 → 账本；只有排版测量换成固定高度。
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
/** 经 Host 暂存读取过的定位符，证明画布没有自己打开会话目录。 */
const stagedLocators: string[] = [];

beforeEach(() => {
  stagedLocators.length = 0;
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const ddl of [
    ...CORE_SCHEMAS, ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS, ...DOCUMENT_REFERENCE_SCHEMAS,
    ...CONVERSATION_SCHEMAS, ...ASSET_LEDGER_SCHEMAS, ...ACTION_LEDGER_SCHEMAS,
  ]) db.exec(ddl);
  const migrationDb = adaptPluginMigrationDatabase(db);
  for (const migration of canvasPluginMigrations) migration.up(migrationDb);
  installPluginHostTestRuntime({ installedPluginIds: ['platform', 'canvas'], enabledPluginIds: ['platform', 'canvas'] });
  backendPluginRegistry.register(platformBackendPlugin);
  backendPluginRegistry.register(createCanvasBackendPlugin(), { allowPluginCli: true });
  installBackendRendererIntegrationPort(canvasRendererIntegration());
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
      computation: { async check() { throw new Error('not used'); }, async layout() { throw new Error('not used'); }, async dispose() {} },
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
  await fsp.mkdir(path.join(root, '.staging'));
  return root;
}

/** 与生产组合根相同的依赖：真实账本、按运行记录得出 Shell 里的执行者，输入文件经 Host 暂存读取。 */
function dependencies(root: string, conversationId: string): PluginCliInvocationDependencies {
  return {
    resolveCli: pluginId => (pluginId === 'canvas' ? canvasCli : undefined),
    internalDataContext: Object.freeze({ databaseService: Object.freeze({ getDb: () => db }) }),
    readConversationProjectId: async () => projectId,
    createConversationInput: ({ signal }) => {
      const session = createConversationFileInputSession({
        conversationId, signal, temporaryDirectory: path.join(root, '.staging'),
        admission: {
          withAdmission: async (_request, admitted) => admitted({
            identity: deriveConversationWorkDirectoryIdentity(conversationId), absolutePath: root, status: 'existing',
          }),
        },
      });
      return {
        stage: locator => {
          stagedLocators.push(locator);
          return session.stage(locator);
        },
        close: () => session.close(),
      };
    },
    actionLedger: {
      actorForRun: (agentRunId, conversationId) => readStoredCommandActor(db, agentRunId, conversationId),
      record: (actor, entry) => createSqliteActionLedger(db).recorderFor(actor, 'fine').record(entry),
    },
    createInvocationId: () => 'invocation',
  };
}

/** 外部 Agent 在终端里运行 `linnya canvas …`：控制桥入口绑定 external，这次调用是入口接纳的原始 Host 工具调用。 */
async function callFromExternalCli(argv: readonly string[], inputFiles: readonly { name: string; text: string }[] = []) {
  const root = await conversationRoot();
  const commandRuntime = createLinnyaCommandRuntime({
    dependencies: {
      ...dependencies(root, CLI_CONVERSATION),
      coreCli: { prepare: () => { throw new Error('Expected the canvas command'); } },
    },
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
    authorizedHostToolCall: { toolName: LINNYA_COMMAND_TOOL_NAME, toolCallId, resultReceiver: 'host_caller' },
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
    linnyaCommandRuntime: commandRuntime,
  };
  return withActionActor({ kind: 'external' }, () => new LinnyaCommandTool().run(
    { argv: ['canvas', ...argv], ...(inputFiles.length ? { input_files: inputFiles } : {}) },
    context,
  ));
}

const STANDARD_SHELL: PluginCliInvocationScope['permission'] = { internalDataAccess: 'allowed', effectiveLevel: 'standard' };

/** Linnya 自己的 Agent 在 Shell 里运行 `linnya canvas`：桥只给 Host 冻结的运行编号，不带执行者，权限是父 Shell 冻结的。 */
async function callFromShell(argv: readonly string[], options: {
  readonly files?: Record<string, string | Uint8Array>;
  readonly permission?: PluginCliInvocationScope['permission'];
  readonly root?: string;
} = {}) {
  const root = options.root ?? await conversationRoot();
  for (const [name, content] of Object.entries(options.files ?? {})) await fsp.writeFile(path.join(root, name), content);
  return invokePluginCliContribution({
    target: { kind: 'plugin', pluginId: 'canvas' },
    argv,
    scope: {
      conversationId: SHELL_CONVERSATION,
      agentRunId: SHELL_RUN,
      conversationRoot: root,
      invocationIdPrefix: 'shell_execution',
      permission: options.permission ?? STANDARD_SHELL,
      permissionSubject: 'this Shell execution',
      hostInference: { status: 'available' },
      signals: [],
    },
    dependencies: dependencies(root, SHELL_CONVERSATION),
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
      { files: { 'ops.json': addCards('通勤时间') } },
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
      { files: { 'ops.json': addCards('写不进账本') } },
    );
    expect(result.exitCode).not.toBe(0);
    expect(runtime.read(canvasId).elements).toHaveLength(0);
  });
});

describe('画布命令按实际读写申报权限，输入文件经 Host 暂存读取', () => {
  const canvas = 'workspace:/板.canvas';
  const commands = {
    read: ['read', canvas],
    apply: ['apply', canvas, '--ops-file', 'ops.json', '--request-id', 'p1'],
    dryRun: ['apply', canvas, '--ops-file', 'ops.json', '--request-id', 'p2', '--dry-run'],
    arrange: ['arrange', canvas, '--request-id', 'p3', '--algorithm', 'grid'],
    render: ['render', canvas],
  } as const;
  const outcome = (argv: readonly string[], permission: PluginCliInvocationScope['permission']) =>
    callFromShell(argv, { files: { 'ops.json': addCards('权限检查') }, permission })
      .then(() => 'allowed', (error: unknown) => (error instanceof PluginCliBridgeFailure ? error.code : 'unexpected'));

  it('只读档与关闭内部数据时的拒绝与以前相同：改画布、写截图都要写权限，读画布只要内部数据', async () => {
    const readOnly = { internalDataAccess: 'allowed', effectiveLevel: 'read_only' } as const;
    const noInternalData = { internalDataAccess: 'denied', effectiveLevel: 'standard' } as const;
    const results: Record<string, string> = {};
    for (const [name, argv] of Object.entries(commands)) {
      results[`read_only:${name}`] = await outcome(argv, readOnly);
      results[`no_internal_data:${name}`] = await outcome(argv, noInternalData);
    }
    expect(results).toEqual({
      'read_only:read': 'allowed',
      'read_only:apply': 'permission_denied',
      'read_only:dryRun': 'permission_denied',
      'read_only:arrange': 'permission_denied',
      'read_only:render': 'permission_denied',
      'no_internal_data:read': 'permission_denied',
      'no_internal_data:apply': 'permission_denied',
      'no_internal_data:dryRun': 'permission_denied',
      'no_internal_data:arrange': 'permission_denied',
      'no_internal_data:render': 'permission_denied',
    });
    // 被拒绝的调用在接触画布之前就停下了。
    expect(runtime.read(canvasId).elements).toHaveLength(0);
  });

  it('操作批次经暂存副本读取，用完由 Host 删除；指向会话目录外的链接在复制前拒绝，画布不变', async () => {
    const root = await conversationRoot();
    const applied = await callFromShell(commands.apply, { root, files: { 'ops.json': addCards('经暂存读取') } });
    expect(applied.exitCode, applied.stdout).toBe(0);
    expect(runtime.read(canvasId).elements).toHaveLength(1);
    expect(await fsp.readdir(path.join(root, '.staging'))).toEqual([]);
    // 路径照写的原样交给 Host，由它按会话目录解析。
    expect(stagedLocators).toEqual(['ops.json']);

    const outside = await conversationRoot();
    await fsp.writeFile(path.join(outside, 'ops.json'), addCards('会话外的批次'));
    await fsp.symlink(path.join(outside, 'ops.json'), path.join(root, 'linked.json'));
    const linked = await callFromShell(['apply', canvas, '--ops-file', 'linked.json', '--request-id', 'p4'], { root });
    expect(linked.exitCode).not.toBe(0);
    expect(stagedLocators).toEqual(['ops.json', 'linked.json']);
    expect(runtime.read(canvasId).elements).toHaveLength(1);
    expect(await fsp.readdir(path.join(root, '.staging'))).toEqual([]);
  });
});

describe('画布正文中的图片经 CLI 写入与读回往返', () => {
  let imageStorageRoot: string;

  beforeAll(async () => {
    imageStorageRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'canvas-cli-image-storage-'));
    const appDataRoot = path.join(imageStorageRoot, 'app-data');
    const workspaceRoot = path.join(imageStorageRoot, 'workspace');
    await Promise.all([fsp.mkdir(appDataRoot), fsp.mkdir(workspaceRoot)]);
    installRuntimePathRoots({
      developmentRoot: process.cwd(),
      appDataRoot,
      workspaceRoot,
      workspaceRootIsCustom: true,
    });
  });

  afterAll(async () => {
    await fsp.rm(imageStorageRoot, { recursive: true, force: true });
  });

  it('Agent 写入含图片表格卡片与读回既有含图片表格卡片后写回均保留受管图片且画布不降级', async () => {
    ensureManagedImageStoreBinding({ db });

    const pngBytes = await sharp({
      create: { width: 16, height: 12, channels: 4, background: { r: 45, g: 120, b: 220, alpha: 1 } },
    }).png().toBuffer();

    // 路径一：Agent 直接经 linnya canvas apply 写入含图片的表格卡片。
    const createOps = JSON.stringify([
      {
        op: 'add',
        type: 'text',
        text: '| 图示 | 说明 |\n| --- | --- |\n| 单元格1<br>![结构图](conversation:/diagram.png) | 第一行<br>第二行 |',
      },
    ]);
    const created = await callFromShell(
      ['apply', 'workspace:/板.canvas', '--ops-file', 'ops.json', '--request-id', 'table-img-add'],
      { files: { 'ops.json': createOps, 'diagram.png': pngBytes } },
    );
    expect(created.exitCode, `${created.stdout}\n${created.stderr}`).toBe(0);

    const snapshotAfterAdd = runtime.read(canvasId);
    expect(snapshotAfterAdd.integrity).toBeUndefined();
    const card = snapshotAfterAdd.elements.find(element => element.type === 'text');
    expect(card).toBeDefined();
    if (!card || card.type !== 'text') throw new Error('expected text card');

    // 检查单元格中图片已被接管为受管资产。
    const cellNodes = card.data.content.content[0]?.content?.[1]?.content?.[0]?.content ?? [];
    expect(cellNodes).toHaveLength(2);
    expect(cellNodes[0]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: '单元格1' }] });
    const adoptedAssetId = cellNodes[1]?.attrs?.assetId;
    expect(typeof adoptedAssetId).toBe('string');
    expect(cellNodes[1]).toMatchObject({
      type: 'image',
      attrs: { src: `asset:${String(adoptedAssetId)}`, alt: '结构图', assetId: adoptedAssetId },
    });

    // 路径二：模拟用户在界面向表格单元格粘贴受管图片并保存后，Agent 经 show 读出再原样经 apply 写回。
    runtime.read(canvasId, projectId, 'user-view');
    const pastedAsset = await createDocumentImageAssetRuntime(db).prepareImageBytes({
      documentId: canvasId,
      bytes: pngBytes,
    });
    runtime.commit({
      documentId: canvasId,
      viewId: 'user-view',
      requestId: 'user-paste-table-image',
      operations: [{
        op: 'addText',
        width: 280,
        height: 180,
        content: {
          type: 'doc',
          content: [{
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [
                  { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '列A' }] }] },
                  { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '列B' }] }] },
                ],
              },
              {
                type: 'tableRow',
                content: [
                  {
                    type: 'tableCell',
                    attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                    content: [
                      { type: 'paragraph', content: [{ type: 'text', text: '单元格1' }] },
                      {
                        type: 'image',
                        attrs: { src: `asset:${pastedAsset.assetId}`, alt: '', title: null, width: null, height: null, assetId: pastedAsset.assetId },
                      },
                    ],
                  },
                  { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '单元格2' }] }] },
                ],
              },
            ],
          }],
        },
      }],
    });

    const pastedCard = runtime.read(canvasId).elements.find(el => el.type === 'text' && el.id !== card.id);
    if (!pastedCard || pastedCard.type !== 'text') throw new Error('expected pasted text card');

    const shown = await callFromShell(['show', 'workspace:/板.canvas', pastedCard.id]);
    expect(shown.exitCode, `${shown.stdout}\n${shown.stderr}`).toBe(0);
    expect(shown.stdout).toContain(`单元格1<br>![](asset:${pastedAsset.assetId})`);

    const updatedMarkdown = [
      '| 列A | 列B |',
      '| --- | --- |',
      `| 单元格1<br>![](asset:${pastedAsset.assetId}) | 已更新 |`,
    ].join('\n');
    const updated = await callFromShell(
      ['apply', 'workspace:/板.canvas', '--ops-file', 'update.json', '--request-id', 'table-img-update'],
      {
        files: {
          'update.json': JSON.stringify([
            { op: 'update', id: pastedCard.id, revision: pastedCard.revision, text: updatedMarkdown },
          ]),
        },
      },
    );
    expect(updated.exitCode, `${updated.stdout}\n${updated.stderr}`).toBe(0);

    const finalSnapshot = runtime.read(canvasId);
    expect(finalSnapshot.integrity).toBeUndefined();
    const reread = finalSnapshot.elements.find(el => el.id === pastedCard.id);
    expect(reread?.type).toBe('text');
    if (reread?.type === 'text') {
      const firstCell = reread.data.content.content[0]?.content?.[1]?.content?.[0]?.content ?? [];
      const secondCell = reread.data.content.content[0]?.content?.[1]?.content?.[1]?.content ?? [];
      expect(firstCell).toMatchObject([
        { type: 'paragraph', content: [{ type: 'text', text: '单元格1' }] },
        { type: 'image', attrs: { src: `asset:${pastedAsset.assetId}`, assetId: pastedAsset.assetId } },
      ]);
      expect(secondCell).toMatchObject([{ type: 'paragraph', content: [{ type: 'text', text: '已更新' }] }]);
    }
  });

  it('Agent 写入图文同段、带链接徽章、标题/列表/任务项内图片的卡片并读回写回均保留受管图片与链接', async () => {
    ensureManagedImageStoreBinding({ db });

    const pngBytes = await sharp({
      create: { width: 16, height: 12, channels: 4, background: { r: 60, g: 150, b: 90, alpha: 1 } },
    }).png().toBuffer();

    const richMarkdown = [
      '## 概览 ![头图](conversation:/badge.png)',
      '',
      '状态 [![构建](conversation:/badge.png)](https://example.com/ci) [![覆盖](conversation:/badge.png "图题")](https://example.com/cov "链题") 完成',
      '',
      '- ![列表图](conversation:/badge.png)',
      '- 图文 ![列表图2](conversation:/badge.png)',
      '',
      '1. [![有序徽章](conversation:/badge.png)](https://example.com/order)',
      '',
      '- [x] [![任务徽章](conversation:/badge.png)](https://example.com/task) 验收',
    ].join('\n');

    const created = await callFromShell(
      ['apply', 'workspace:/板.canvas', '--ops-file', 'rich.json', '--request-id', 'rich-img-add'],
      {
        files: {
          'rich.json': JSON.stringify([{ op: 'add', type: 'text', text: richMarkdown }]),
          'badge.png': pngBytes,
        },
      },
    );
    expect(created.exitCode, `${created.stdout}\n${created.stderr}`).toBe(0);

    const snapshot = runtime.read(canvasId);
    expect(snapshot.integrity).toBeUndefined();
    const card = snapshot.elements.find(el => el.type === 'text');
    if (!card || card.type !== 'text') throw new Error('expected text card');

    const shown = await callFromShell(['show', 'workspace:/板.canvas', card.id]);
    expect(shown.exitCode, `${shown.stdout}\n${shown.stderr}`).toBe(0);
    const shownPayload = JSON.parse(shown.stdout) as { elements: Array<{ text: string }> };
    const projectedBody = shownPayload.elements[0]?.text ?? '';
    expect(projectedBody).toContain('## 概览');
    expect(projectedBody).toContain('](https://example.com/ci)');
    expect(projectedBody).toContain('](https://example.com/cov "链题")');
    expect(projectedBody).toContain('](https://example.com/order)');
    expect(projectedBody).toContain('](https://example.com/task)');

    const updated = await callFromShell(
      ['apply', 'workspace:/板.canvas', '--ops-file', 'roundtrip.json', '--request-id', 'rich-img-update'],
      {
        files: {
          'roundtrip.json': JSON.stringify([
            { op: 'update', id: card.id, revision: card.revision, text: projectedBody },
          ]),
        },
      },
    );
    expect(updated.exitCode, `${updated.stdout}\n${updated.stderr}`).toBe(0);

    const after = runtime.read(canvasId);
    expect(after.integrity).toBeUndefined();
    const reread = after.elements.find(el => el.id === card.id);
    if (!reread || reread.type !== 'text') throw new Error('expected updated text card');
    expect(reread.data.content).toEqual(card.data.content);
  });

  it('Agent 写入编号步骤代码块、嵌套圆点代码块、四格缩进代码块与行内 $$ 并多次读回写回保持无损稳定', async () => {
    const F = '```';
    const listCodeMarkdown = [
      '1. 拉取更新',
      `   ${F}sh`,
      '   git pull',
      '     two-space',
      `   ${F}`,
      '   - 子步骤',
      `     ${F}sh`,
      '     pnpm test',
      `     ${F}`,
      '',
      '- 配置片段',
      `    ${F}json`,
      '    { "ok": true }',
      `    ${F}`,
      '',
      '正文含 `$$` 与 `` `code` ``。',
    ].join('\n');

    const created = await callFromShell(
      ['apply', 'workspace:/板.canvas', '--ops-file', 'list-code.json', '--request-id', 'list-code-add'],
      { files: { 'list-code.json': JSON.stringify([{ op: 'add', type: 'text', text: listCodeMarkdown }]) } },
    );
    expect(created.exitCode, `${created.stdout}\n${created.stderr}`).toBe(0);

    const snapshot = runtime.read(canvasId);
    expect(snapshot.integrity).toBeUndefined();
    const card = snapshot.elements.find(el => el.type === 'text');
    if (!card || card.type !== 'text') throw new Error('expected text card');

    const shown1 = await callFromShell(['show', 'workspace:/板.canvas', card.id]);
    expect(shown1.exitCode, `${shown1.stdout}\n${shown1.stderr}`).toBe(0);
    const body1 = (JSON.parse(shown1.stdout) as { elements: Array<{ text: string }> }).elements[0]?.text ?? '';
    expect(body1).toContain(`1. 拉取更新\n   ${F}sh\n   git pull\n     two-space\n   ${F}`);
    expect(body1).toContain(`   - 子步骤\n     ${F}sh\n     pnpm test\n     ${F}`);
    expect(body1).toContain(`- 配置片段\n  ${F}json\n  { "ok": true }\n  ${F}`);
    expect(body1).toContain('正文含 `$$` 与 `` `code` ``。');

    // 再写回并二次 show：内容、缩进与空格完全一致。
    const updated = await callFromShell(
      ['apply', 'workspace:/板.canvas', '--ops-file', 'list-code-rt.json', '--request-id', 'list-code-rt'],
      {
        files: {
          'list-code-rt.json': JSON.stringify([
            { op: 'update', id: card.id, revision: card.revision, text: body1 },
          ]),
        },
      },
    );
    expect(updated.exitCode, `${updated.stdout}\n${updated.stderr}`).toBe(0);

    const shown2 = await callFromShell(['show', 'workspace:/板.canvas', card.id]);
    expect(shown2.exitCode, `${shown2.stdout}\n${shown2.stderr}`).toBe(0);
    const body2 = (JSON.parse(shown2.stdout) as { elements: Array<{ text: string }> }).elements[0]?.text ?? '';
    expect(body2).toBe(body1);
  });
});
