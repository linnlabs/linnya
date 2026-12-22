import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CommandAgentRunIdSchema,
  CommandConversationIdSchema,
  CommandLaunchEnvironmentV1Schema,
  CommandOriginToolCallIdSchema,
  CommandResolvedShellV1Schema,
  parseCommandExecutionTerminal,
  parseCommandRunnerEvent,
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
import type { ConversationWorkDirectoryAdmissionPort } from 'src/app-hosts/linnya/application/conversation-lifecycle';
import { COMMAND_APPROVAL_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/command-approvals';
import { COMMAND_CARD_SETTLEMENT_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/command-card-settlements';
import { CONVERSATION_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/event-store/conversation.schema';
import { COMMAND_RUNNER_READY_FRAME } from 'src/infra/adapters/command-runtime/runner';
import { createCommandApprovalHost } from '../../approval-host';
import { createCommandCardControlHost } from '../../command-card-control-host';
import { resolveLinnyaCommandConstructionPolicy } from '../functions/resolveLinnyaCommandConstructionPolicy';
import { createCommandProductionScope } from './createCommandProductionScope';

const tempRoots: string[] = [];
const databases: Database.Database[] = [];

afterEach(async () => {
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
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY); CREATE TABLE assets (id TEXT PRIMARY KEY)');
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
  readonly disconnectCount: () => number;
} {
  const forkCalls: Array<{ readonly emitReady?: boolean }> = [];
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

  return { port, forkCalls, disconnectCount: () => disconnects };
}

describe('createCommandProductionScope prewarm wiring', () => {
  it('wires prewarm decorator by default, exposes warmUpRunner/metrics, and disposes idle spares on endOwnerAndWait', async () => {
    const root = await createRoot();
    const conversationRoot = path.join(root, 'conversation');
    await fsp.mkdir(conversationRoot, { recursive: true });
    const conversationId = CommandConversationIdSchema.parse(`conv-${randomUUID()}`);
    const runner = createReadyAwareFakeRunner();

    const scope = await createCommandProductionScope({
      credentialFilePath: path.join(root, '.credential-fixture', 'config', 'credentials.json'),
      db: createDatabase(conversationId),
      readUserCustomizations: () => { throw new Error('unused'); },
      conversationAdmission: createAdmission({ conversationId, conversationRoot }),
      approvalHost: createCommandApprovalHost(),
      commandExecutionAudit: { async record() {} },
      presentationHost: createCommandCardControlHost({}),
      constructionPolicy: resolveLinnyaCommandConstructionPolicy(8 * 1_024 ** 3),
      runtimeFacts: {
        shell: CommandResolvedShellV1Schema.parse({
          platform: 'macos',
          shell_semantics_id: 'zsh',
          shell_version: '5.9',
          snapshot_revision: 'rev-prewarm-scope',
          output_text_encoding: 'utf-8',
          command_invocation_profile_id: 'plain-v1',
          executable_path: '/bin/zsh',
          argv_prefix: ['-f', '-c'],
        }),
        environment: CommandLaunchEnvironmentV1Schema.parse({
          revision: 'rev-prewarm-scope',
          entries: { PATH: '/usr/bin:/bin' },
        }),
        platformRuntime: { schema_version: 1, platform: 'darwin' },
      },
      runnerProcess: runner.port,
      artifactStorageRoot: path.join(root, 'artifacts'),
      resolveToolOutputBlobsDirectory: () => path.join(root, 'blobs'),
      resolvePluginCli: () => undefined,
    });

    // 模拟模型开始流式输出 shell 工具调用时触发预热。
    scope.warmUpRunner?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(scope.hasExecutingCommands()).toBe(false);
    expect(scope.readRunnerPrewarmMetrics?.()).toMatchObject({
      warmUpTriggers: 1,
      slotState: 'ready',
    });

    const permissionSettings = {
      schema_version: 1 as const,
      kind: 'command_permission_settings' as const,
      revision: 1,
      permission_level: 'standard' as const,
      internal_data_access: 'denied' as const,
      external_command_approval: 'user_only' as const,
      gui_control: 'denied' as const,
      local_ipc_control: 'denied' as const,
      process_lifecycle: 'terminate_with_run' as const,
    };

    for (let index = 0; index < 2; index += 1) {
      const agentRunId = CommandAgentRunIdSchema.parse(`run-${index}`);
      const result = await scope.shellToolRuntime.executeShell({
        arguments: { command: `printf cmd-${index}`, initial_wait_ms: 1_000 },
        conversationId,
        agentRunId,
        originToolCallId: CommandOriginToolCallIdSchema.parse(`call-${index}`),
        toolOutputInstanceId: 'default',
        commandRunPermission: {
          status: 'available',
          snapshot: createCommandRunPermissionSnapshot({
            settings: permissionSettings,
            rootAgentRunId: agentRunId,
            capturedAtMs: 100 + index,
          }),
        },
      });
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

    const scope = await createCommandProductionScope({
      credentialFilePath: path.join(root, '.credential-fixture', 'config', 'credentials.json'),
      db: createDatabase(conversationId),
      readUserCustomizations: () => { throw new Error('unused'); },
      conversationAdmission: createAdmission({ conversationId, conversationRoot }),
      approvalHost: createCommandApprovalHost(),
      commandExecutionAudit: { async record() {} },
      presentationHost: createCommandCardControlHost({}),
      constructionPolicy: resolveLinnyaCommandConstructionPolicy(8 * 1_024 ** 3),
      runtimeFacts: {
        shell: CommandResolvedShellV1Schema.parse({
          platform: 'macos',
          shell_semantics_id: 'zsh',
          shell_version: '5.9',
          snapshot_revision: 'rev-no-prewarm',
          output_text_encoding: 'utf-8',
          command_invocation_profile_id: 'plain-v1',
          executable_path: '/bin/zsh',
          argv_prefix: ['-f', '-c'],
        }),
        environment: CommandLaunchEnvironmentV1Schema.parse({
          revision: 'rev-no-prewarm',
          entries: { PATH: '/usr/bin:/bin' },
        }),
        platformRuntime: { schema_version: 1, platform: 'darwin' },
      },
      runnerProcess: runner.port,
      runnerPrewarm: false,
      artifactStorageRoot: path.join(root, 'artifacts'),
      resolveToolOutputBlobsDirectory: () => path.join(root, 'blobs'),
      resolvePluginCli: () => undefined,
    });

    scope.warmUpRunner?.();
    expect(runner.forkCalls).toEqual([]);
    expect(scope.readRunnerPrewarmMetrics?.().slotState).toBe('disposed');

    await scope.endOwnerAndWait();
  });
});
