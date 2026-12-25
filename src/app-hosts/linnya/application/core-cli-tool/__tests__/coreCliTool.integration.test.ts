import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import { SHARED_LINNYA_COMMAND_NAMES } from '@app/schemas/linnya-commands';
import {
  CoreCliToolStructuredResultSchema,
  readCoreCliExitCode,
  type ConversationExternalSender,
  type CoreCliToolResultData,
} from '@app/schemas';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readToolExecutionErrorCode } from 'src/app-hosts/linnya/adapters/tools/functions/readToolExecutionErrorCode';
import { getBuiltinAgentDefinitions } from 'src/app-hosts/linnya/agent-registry/builtin/builtin-agent-definitions';
import { createCommandRunPermissionSnapshot } from 'src/domains/commands/features/permission-settings';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { CoreCliTool } from 'src/tools/commands/core_cli';
import type { ToolContext } from 'src/tools/types';
import type { ConversationWorkDirectoryAdmissionPort } from '../../conversation-lifecycle';
import { createCoreCliToolRuntime, type CoreCliToolDiagnosticPort } from '..';

const CONVERSATION_ID = 'conversation-core-cli-tool';
const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

async function createConversationRoot(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-core-cli-tool-'));
  temporaryRoots.push(root);
  return root;
}

function permissionContext(input: {
  readonly level?: 'read_only' | 'standard' | 'full_access';
  readonly internalDataAccess?: 'allowed' | 'denied';
} = {}) {
  return {
    status: 'available',
    snapshot: createCommandRunPermissionSnapshot({
      settings: {
        schema_version: 1,
        kind: 'command_permission_settings',
        revision: 1,
        permission_level: input.level ?? 'standard',
        internal_data_access: input.internalDataAccess ?? 'allowed',
        external_command_approval: 'user_only',
        gui_control: 'denied',
        local_ipc_control: 'denied',
        process_lifecycle: 'terminate_with_run',
      },
      rootAgentRunId: CommandAgentRunIdSchema.parse('run_core_cli_tool'),
      capturedAtMs: 10,
    }),
  } as const;
}

function createHarness(input: {
  readonly conversationRoot: string;
  readonly coreCli: BackendPluginCliContribution;
  readonly permission?: ReturnType<typeof permissionContext>;
  readonly externalSender?: ConversationExternalSender | null;
}) {
  const admissions: string[] = [];
  const admission: ConversationWorkDirectoryAdmissionPort = {
    async withAdmission(request, admitted) {
      admissions.push(String(request.conversationId));
      return admitted({
        identity: deriveConversationWorkDirectoryIdentity(CONVERSATION_ID),
        absolutePath: input.conversationRoot,
        status: 'existing',
      });
    },
  };
  const diagnostics: Parameters<CoreCliToolDiagnosticPort['recordUnexpectedFailure']>[0][] = [];
  const runtime = createCoreCliToolRuntime({
    dependencies: {
      coreCli: input.coreCli,
      resolveCli: () => undefined,
      internalDataContext: Object.freeze({ databaseService: Object.freeze({ getDb: () => 'workspace-db' }) }),
      readConversationProjectId: async conversationId => (conversationId === CONVERSATION_ID ? 'project-1' : null),
    },
    conversationAdmission: admission,
    readExternalSender: runId => (runId === 'run_core_cli_tool'
      ? (input.externalSender === undefined ? { entry: 'linnya_cli' } : input.externalSender)
      : null),
    diagnostics: { recordUnexpectedFailure: failure => diagnostics.push(failure) },
    createInvocationId: () => 'invocation-1',
    createCorrelationId: () => 'correlation-1',
  });
  const context: ToolContext = {
    conversationId: CONVERSATION_ID,
    runId: RunIdSchema.parse('run_core_cli_tool'),
    parentToolCallId: ToolCallIdSchema.parse('call_core_cli_tool'),
    commandRunPermission: input.permission ?? permissionContext(),
    coreCliToolRuntime: runtime,
  };
  return {
    admissions,
    diagnostics,
    run: (args: Record<string, unknown>) => new CoreCliTool().run(args, context),
  };
}

function parseData(output: string): CoreCliToolResultData {
  return CoreCliToolStructuredResultSchema.parse(JSON.parse(output)).data;
}

describe('core_cli 工具：外部命令行调用安全无模型 Core CLI 子集', () => {
  it('在会话工作目录准入内执行白名单子命令，且支持 read_only 档位下的只读命令', async () => {
    const root = await createConversationRoot();
    const prepareSpy = vi.fn<BackendPluginCliContribution['prepare']>(({ argv }) => ({
      status: 'ready',
      plan: {
        access: {
          internalDataAccess: 'required',
          conversationFiles: 'none',
          externalFiles: 'denied',
          network: 'denied',
          guiControl: 'denied',
          localIpcControl: 'denied',
        },
        execute: async ({ projectId }) => ({
          exitCode: 0,
          stdout: JSON.stringify({ subcommand: argv[0], projectId }),
          stderr: '',
        }),
      },
    }));
    const harness = createHarness({
      conversationRoot: root,
      coreCli: { prepare: prepareSpy },
      permission: permissionContext({ level: 'read_only' }),
    });

    for (const command of SHARED_LINNYA_COMMAND_NAMES) await harness.run({ argv: [command] });
    expect(prepareSpy).toHaveBeenCalledTimes(SHARED_LINNYA_COMMAND_NAMES.length);

    const output = await harness.run({ argv: ['history', 'workspace:/notes.md'] });
    expect(harness.admissions).toContain(CONVERSATION_ID);
    expect(parseData(output)).toEqual({
      argv: ['history', 'workspace:/notes.md'],
      exit_code: 0,
      stdout: '{"subcommand":"history","projectId":"project-1"}',
      stderr: '',
    });
  });

  it('在进入 prepare 之前拒绝非白名单子命令', async () => {
    const root = await createConversationRoot();
    const prepareSpy = vi.fn<BackendPluginCliContribution['prepare']>();
    const harness = createHarness({
      conversationRoot: root,
      coreCli: { prepare: prepareSpy },
    });

    for (const blocked of ['conversations', 'changes', 'schema', 'props', 'image', 'palette']) {
      await expect(harness.run({ argv: [blocked] })).rejects.toThrow('permission_denied');
    }
    expect(prepareSpy).not.toHaveBeenCalled();
    expect(harness.admissions).toEqual([]);
  });

  it('参数过长或过多时说明上限，不进入命令', async () => {
    const harness = createHarness({
      conversationRoot: await createConversationRoot(),
      coreCli: { prepare: () => ({ status: 'completed', result: { exitCode: 0, stdout: 'ran', stderr: '' } }) },
    });
    const run = (argv: string[]) => harness.run({ argv });
    await expect(run(['schedules', 'a'.repeat(4096)])).resolves.toContain('ran');
    await expect(run(['schedules', 'a'.repeat(4097)])).rejects.toThrow('One argument can have at most 4096 characters');
    await expect(run(Array.from({ length: 65 }, () => 'x'))).rejects.toThrow('A command can have at most 64 arguments');
  });

  it('命令没有成功时，失败文字是命令自己的说明，错误码带着它的退出码', async () => {
    const root = await createConversationRoot();
    const harness = createHarness({
      conversationRoot: root,
      coreCli: { prepare: ({ argv }) => ({ status: 'completed', result: argv[1] === 'show'
        ? { exitCode: 1, stdout: '', stderr: 'task_not_found: Scheduled task not found.\n' }
        : { exitCode: 77, stdout: '', stderr: '' } }) },
    });
    const failure = async (argv: readonly string[]) => harness.run({ argv }).then(
      () => { throw new Error('Expected a failure'); },
      (error: unknown) => ({ message: error instanceof Error ? error.message : '', exitCode: readCoreCliExitCode(readToolExecutionErrorCode(error)) }),
    );
    expect(await failure(['schedules', 'show', 'x'])).toEqual({ message: 'task_not_found: Scheduled task not found.', exitCode: 1 });
    expect(await failure(['schedules', 'delete'])).toEqual({ message: 'linnya schedules exited with code 77.', exitCode: 77 });
    expect(await failure(['changes'])).toMatchObject({ exitCode: 77 });
    expect(readCoreCliExitCode('image_generation.model_not_configured')).toBeUndefined();
  });

  it('read_only 档位在 execute 前拒绝申报写会话文件的命令', async () => {
    const root = await createConversationRoot();
    const executeSpy = vi.fn();
    const harness = createHarness({
      conversationRoot: root,
      permission: permissionContext({ level: 'read_only' }),
      coreCli: {
        prepare: () => ({
          status: 'ready',
          plan: {
            access: {
              internalDataAccess: 'required',
              conversationFiles: 'write',
              externalFiles: 'denied',
              network: 'denied',
              guiControl: 'denied',
              localIpcControl: 'denied',
            },
            execute: executeSpy,
          },
        }),
      },
    });

    await expect(harness.run({ argv: ['diff', 'workspace:/notes.md', '--out'] }))
      .rejects.toThrow('permission_denied');
    expect(executeSpy).not.toHaveBeenCalled();
  });

  it('声明 hostInference 的命令以 permission_denied 拒绝，且 --help 仅显示外部白名单', async () => {
    const root = await createConversationRoot();
    const executeSpy = vi.fn();
    const harness = createHarness({
      conversationRoot: root,
      coreCli: {
        prepare: () => ({
          status: 'ready',
          plan: {
            access: {
              internalDataAccess: 'write',
              conversationFiles: 'none',
              externalFiles: 'denied',
              network: 'denied',
              guiControl: 'denied',
              localIpcControl: 'denied',
              hostInference: ['text'],
            },
            execute: executeSpy,
          },
        }),
      },
    });

    await expect(harness.run({ argv: ['diff', 'workspace:/notes.md'] }))
      .rejects.toThrow('permission_denied');
    expect(executeSpy).not.toHaveBeenCalled();

    const helpData = parseData(await harness.run({ argv: ['--help'] }));
    expect(helpData.stdout).toContain('history, diff, restore, schedules');
  });

  it('core_cli 绝不进入 Linnya Agent 默认工具清单', () => {
    for (const definition of getBuiltinAgentDefinitions()) {
      expect(definition.config?.availableTools ?? []).not.toContain('core_cli');
      expect(definition.config?.availableTools ?? []).not.toContain('plugin_cli');
    }
  });
});
