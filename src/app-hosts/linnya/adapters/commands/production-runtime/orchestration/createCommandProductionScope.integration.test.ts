import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CommandAgentRunIdSchema,
  CommandConversationIdSchema,
  CommandLaunchEnvironmentV1Schema,
  CommandOriginToolCallIdSchema,
  CommandResolvedShellV1Schema,
  parseCommandExecutionTerminal,
  parseCommandRunnerEvent,
  type CommandConversationId,
  type CommandLaunchSnapshotV1,
  type CommandRunnerRequestV1,
} from '@app/schemas/commands';
import {
  createCommandRunPermissionSnapshot,
  type CommandRunnerProcessForkOptions,
  type CommandRunnerProcessHandlers,
  type CommandRunnerProcessPort,
} from 'src/domains/commands';
import {
  ConversationWorkDirectoryConversationIdSchema,
  ConversationWorkDirectoryDigestSchema,
  ConversationWorkDirectoryKeySchema,
} from 'src/domains/conversation-files';
import { createProjectLifecycle, PROJECT_SCHEMAS } from 'src/domains/projects';
import { createHostProjectLocalFolders } from 'src/app-hosts/linnya/adapters/project-local-folder';
import type { ConversationWorkDirectoryAdmissionPort } from 'src/app-hosts/linnya/application/conversation-lifecycle';
import { COMMAND_APPROVAL_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/command-approvals';
import { COMMAND_CARD_SETTLEMENT_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/command-card-settlements';
import { CONVERSATION_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/event-store/conversation.schema';
import { COMMAND_RUNNER_READY_FRAME } from 'src/infra/adapters/command-runtime/runner';
import { pathManager } from 'src/shared/utils/pathManager';
import { createCommandApprovalHost } from '../../approval-host';
import { createCommandCardControlHost } from '../../command-card-control-host';
import type { ExecuteShellToolRequest } from '../../shell-runtime';
import { resolveLinnyaCommandConstructionPolicy } from '../functions/resolveLinnyaCommandConstructionPolicy';
import { createCommandProductionScope } from './createCommandProductionScope';

const tempRoots: string[] = [];
const databases: Database.Database[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of databases.splice(0)) db.close();
  await Promise.all(tempRoots.splice(0).map(root => (
    fsp.rm(root, { recursive: true, force: true })
  )));
});

async function createRoot(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-command-scope-prewarm-'));
  tempRoots.push(root);
  return root;
}

function createDatabase(conversationId: string): Database.Database {
  const db = new Database(':memory:');
  databases.push(db);
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE assets (id TEXT PRIMARY KEY)');
  for (const schema of PROJECT_SCHEMAS) db.exec(schema);
  for (const schema of CONVERSATION_SCHEMAS) db.exec(schema);
  for (const schema of COMMAND_APPROVAL_SCHEMAS) db.exec(schema);
  for (const schema of COMMAND_CARD_SETTLEMENT_SCHEMAS) db.exec(schema);
  db.prepare(
    'INSERT INTO conversations (conversation_id, created_at, last_event_at) VALUES (?, 0, 0)',
  ).run(conversationId);
  return db;
}

function createAdmission(input: {
  readonly conversationId: string;
  readonly conversationRoot: string;
}): ConversationWorkDirectoryAdmissionPort {
  return {
    async withAdmission(_request, admitted) {
      return admitted({
        identity: {
          kind: 'linnya_conversation_work_directory',
          revision: 1,
          conversationId: ConversationWorkDirectoryConversationIdSchema.parse(
            input.conversationId,
          ),
          conversationIdDigest: ConversationWorkDirectoryDigestSchema.parse('a'.repeat(64)),
          directoryKey: ConversationWorkDirectoryKeySchema.parse(
            `conversation_${'a'.repeat(64)}`,
          ),
        },
        absolutePath: input.conversationRoot,
        status: 'existing',
      });
    },
  };
}

function createReadyAwareFakeRunner(): {
  readonly port: CommandRunnerProcessPort;
  readonly forkCalls: Array<{ readonly emitReady?: boolean }>;
  readonly launches: CommandLaunchSnapshotV1[];
  readonly disconnectCount: () => number;
} {
  const forkCalls: Array<{ readonly emitReady?: boolean }> = [];
  const launches: CommandLaunchSnapshotV1[] = [];
  let disconnects = 0;

  const port: CommandRunnerProcessPort = {
    fork(handlers: CommandRunnerProcessHandlers, options?: CommandRunnerProcessForkOptions) {
      forkCalls.push({ emitReady: options?.emitReady });
      if (options?.emitReady) {
        queueMicrotask(() => handlers.onMessage(COMMAND_RUNNER_READY_FRAME));
      }
      return {
        async send(request: CommandRunnerRequestV1) {
          if (request.kind !== 'command_runner_start') return;
          launches.push(request.launch);
          const identity = request.launch.proposal.identity;
          const output = Buffer.from(`ok:${request.launch.proposal.command}\n`, 'utf8');
          queueMicrotask(() => {
            handlers.onMessage(parseCommandRunnerEvent({
              protocol_version: 1,
              kind: 'command_runner_started',
              identity,
              started_at_ms: Date.now(),
            }));
            handlers.onMessage(parseCommandRunnerEvent({
              protocol_version: 1,
              kind: 'command_runner_output',
              identity,
              channel: 'stdout',
              sequence: 0,
              bytes: output,
            }));
            handlers.onMessage(parseCommandRunnerEvent({
              protocol_version: 1,
              kind: 'command_runner_terminal',
              terminal: parseCommandExecutionTerminal({
                protocol_version: 1,
                kind: 'command_execution_terminal',
                identity,
                settled_at_ms: Date.now(),
                outcome: 'execution_ended',
                termination_cause: 'natural_exit',
                process_exit: { status: 'observed', exit_code: 0, signal: null },
                output_drain: { status: 'complete' },
                tree_cleanup: { status: 'succeeded' },
                resource_release: { status: 'succeeded' },
              }),
              output_sources: {
                mode: 'pipe',
                stdout: {
                  source_completion: 'complete',
                  next_sequence: 1,
                  observed_bytes: output.byteLength,
                },
                stderr: {
                  source_completion: 'complete',
                  next_sequence: 0,
                  observed_bytes: 0,
                },
              },
            }));
            handlers.onClose();
          });
        },
        disconnect() {
          disconnects += 1;
          queueMicrotask(() => handlers.onClose());
        },
        kill() {
          queueMicrotask(() => handlers.onClose());
        },
      };
    },
  };

  return { port, forkCalls, launches, disconnectCount: () => disconnects };
}

function openScope(input: {
  readonly root: string;
  readonly conversationRoot: string;
  readonly conversationId: string;
  readonly runner: ReturnType<typeof createReadyAwareFakeRunner>;
  readonly db: Database.Database;
  readonly runnerPrewarm?: false;
}) {
  return createCommandProductionScope({
    credentialFilePath: path.join(input.root, '.credential-fixture', 'config', 'credentials.json'),
    db: input.db,
    readUserCustomizations: () => { throw new Error('unused'); },
    conversationAdmission: createAdmission(input),
    approvalHost: createCommandApprovalHost(),
    commandExecutionAudit: { async record() {} },
    presentationHost: createCommandCardControlHost({}),
    constructionPolicy: resolveLinnyaCommandConstructionPolicy(8 * 1_024 ** 3),
    runtimeFacts: {
      shell: CommandResolvedShellV1Schema.parse({
        platform: 'macos',
        shell_semantics_id: 'zsh',
        shell_version: '5.9',
        snapshot_revision: 'rev-scope',
        output_text_encoding: 'utf-8',
        command_invocation_profile_id: 'plain-v1',
        executable_path: '/bin/zsh',
        argv_prefix: ['-f', '-c'],
      }),
      environment: CommandLaunchEnvironmentV1Schema.parse({
        revision: 'rev-scope',
        entries: { PATH: '/usr/bin:/bin' },
      }),
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    },
    runnerProcess: input.runner.port,
    ...(input.runnerPrewarm === undefined ? {} : { runnerPrewarm: input.runnerPrewarm }),
    artifactStorageRoot: path.join(input.root, 'artifacts'),
    resolveToolOutputBlobsDirectory: () => path.join(input.root, 'blobs'),
    listPluginClis: () => [],
  });
}

function standardRequest(conversationId: CommandConversationId, index: number): ExecuteShellToolRequest {
  const agentRunId = CommandAgentRunIdSchema.parse(`run-${index}`);
  return {
    arguments: { command: `printf cmd-${index}`, initial_wait_ms: 1_000 },
    conversationId,
    agentRunId,
    originToolCallId: CommandOriginToolCallIdSchema.parse(`call-${index}`),
    toolOutputInstanceId: 'default',
    commandRunPermission: {
      status: 'available',
      snapshot: createCommandRunPermissionSnapshot({
        settings: {
          schema_version: 1,
          kind: 'command_permission_settings',
          revision: 1,
          permission_level: 'standard',
          internal_data_access: 'denied',
          external_command_approval: 'user_only',
          gui_control: 'denied',
          local_ipc_control: 'denied',
          process_lifecycle: 'terminate_with_run',
        },
        rootAgentRunId: agentRunId,
        capturedAtMs: 100 + index,
      }),
    },
  };
}

describe('createCommandProductionScope prewarm wiring', () => {
  it('wires prewarm decorator by default, exposes warmUpRunner/metrics, and disposes idle spares on endOwnerAndWait', async () => {
    const root = await createRoot();
    const conversationRoot = path.join(root, 'conversation');
    await fsp.mkdir(conversationRoot, { recursive: true });
    const conversationId = CommandConversationIdSchema.parse(`conv-${randomUUID()}`);
    const runner = createReadyAwareFakeRunner();

    const scope = await openScope({ root, conversationRoot, conversationId, runner, db: createDatabase(conversationId) });

    // 模拟模型开始流式输出 shell 工具调用时触发预热。
    scope.warmUpRunner?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(scope.hasExecutingCommands()).toBe(false);
    expect(scope.readRunnerPrewarmMetrics?.()).toMatchObject({
      warmUpTriggers: 1,
      slotState: 'ready',
    });

    for (let index = 0; index < 2; index += 1) {
      const result = await scope.shellToolRuntime.executeShell(standardRequest(conversationId, index));
      expect(result).toMatchObject({ status: 'completed' });
    }

    expect(scope.readRunnerPrewarmMetrics?.()).toMatchObject({
      warmHits: 2,
      misses: 0,
      slotState: 'ready',
    });
    expect(scope.hasExecutingCommands()).toBe(false);

    await scope.endOwnerAndWait();
    expect(runner.disconnectCount()).toBe(1);
    expect(scope.readRunnerPrewarmMetrics?.()).toMatchObject({
      retiredOnDispose: 1,
      retiredUnused: 1,
      slotState: 'disposed',
    });
  });

  it('supports runnerPrewarm: false for cold-start comparison without spawning spares', async () => {
    const root = await createRoot();
    const conversationRoot = path.join(root, 'conversation');
    await fsp.mkdir(conversationRoot, { recursive: true });
    const conversationId = CommandConversationIdSchema.parse(`conv-${randomUUID()}`);
    const runner = createReadyAwareFakeRunner();

    const scope = await openScope({
      root, conversationRoot, conversationId, runner, db: createDatabase(conversationId), runnerPrewarm: false,
    });

    scope.warmUpRunner?.();
    expect(runner.forkCalls).toEqual([]);
    expect(scope.readRunnerPrewarmMetrics?.().slotState).toBe('disposed');

    await scope.endOwnerAndWait();
  });
});

describe('createCommandProductionScope 与项目的本地文件夹', () => {
  it('命令带上对话所属项目当前能用的文件夹；移走、清空或对话不属于项目时不带', async () => {
    const root = await createRoot();
    const conversationRoot = path.join(root, 'conversation');
    const folder = path.join(root, '合同');
    await Promise.all([conversationRoot, folder].map(directory => fsp.mkdir(directory)));
    const conversationId = CommandConversationIdSchema.parse(`conv-${randomUUID()}`);
    const runner = createReadyAwareFakeRunner();
    const db = createDatabase(conversationId);
    const localFolders = createHostProjectLocalFolders(db);
    const projectId = createProjectLifecycle(db).create({ name: '合同' });
    const admitted = await localFolders.admit(folder);
    localFolders.save(projectId, admitted.path);
    const scope = await openScope({ root, conversationRoot, conversationId, runner, db });

    const steps: Array<() => unknown> = [
      () => undefined,
      () => db.prepare('UPDATE conversations SET project_id = ? WHERE conversation_id = ?').run(projectId, conversationId),
      () => fsp.rename(folder, path.join(root, '改名了')),
      () => fsp.rename(path.join(root, '改名了'), folder),
      () => localFolders.save(projectId, null),
    ];
    for (const [index, step] of steps.entries()) {
      await step();
      await expect(scope.shellToolRuntime.executeShell(standardRequest(conversationId, index)))
        .resolves.toMatchObject({ status: 'completed' });
    }

    expect(runner.launches.map(launch => launch.local_folder))
      .toEqual([undefined, admitted.path, undefined, admitted.path, undefined]);
    await scope.endOwnerAndWait();
  });

  it('项目没登记本地文件夹时，取过定时脚本目录之后的命令能写进那个目录；登记了却打不开时不换成它', async () => {
    const root = await createRoot();
    const conversationRoot = path.join(root, 'conversation');
    const folder = path.join(root, '合同');
    await Promise.all([conversationRoot, folder].map(directory => fsp.mkdir(directory)));
    vi.spyOn(pathManager, 'getAppDataPath').mockReturnValue(path.join(root, 'data'));
    const conversationId = CommandConversationIdSchema.parse(`conv-${randomUUID()}`);
    const runner = createReadyAwareFakeRunner();
    const db = createDatabase(conversationId);
    const localFolders = createHostProjectLocalFolders(db);
    const projectId = createProjectLifecycle(db).create({ name: '热点' });
    db.prepare('UPDATE conversations SET project_id = ? WHERE conversation_id = ?').run(projectId, conversationId);
    const scope = await openScope({ root, conversationRoot, conversationId, runner, db });

    const steps: Array<() => unknown> = [
      () => undefined,
      () => scope.scheduledCommand.scriptFolder(projectId),
      async () => localFolders.save(projectId, (await localFolders.admit(folder)).path),
      () => fsp.rename(folder, path.join(root, '改名了')),
    ];
    for (const [index, step] of steps.entries()) {
      await step();
      await expect(scope.shellToolRuntime.executeShell(standardRequest(conversationId, index)))
        .resolves.toMatchObject({ status: 'completed' });
    }

    const managed = path.join(await fsp.realpath(root), 'data', 'scheduled-commands');
    expect(runner.launches.map(launch => launch.local_folder)).toEqual([
      undefined, expect.stringContaining(managed + path.sep), path.join(await fsp.realpath(root), '合同'), undefined,
    ]);
    await scope.endOwnerAndWait();
  });
});
