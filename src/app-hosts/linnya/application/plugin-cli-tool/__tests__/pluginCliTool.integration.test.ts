import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import {
  PluginCliToolStructuredResultSchema,
  type ConversationExternalSender,
  type PluginCliToolResultData,
} from '@app/schemas';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCommandRunPermissionSnapshot } from 'src/domains/commands/features/permission-settings';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { createConversationFileInputSession } from 'src/app-hosts/linnya/adapters/plugin-file-input';
import { PluginCliTool } from 'src/tools/commands/plugin_cli';
import type { ToolContext } from 'src/tools/types';
import type { ConversationWorkDirectoryAdmissionPort } from '../../conversation-lifecycle';
import {
  activateDesiredBackendPluginClis,
  clearBackendPluginClisForTests,
  deactivateStaleBackendPluginClis,
} from '../../../plugin-registry/pluginCliInvocationRuntime';
import type { BackendPluginCliRegistration } from '../../../plugin-registry/registry';
import { createPluginCliToolRuntime, type PluginCliToolDiagnosticPort } from '..';

const CONVERSATION_ID = 'conversation-plugin-cli-tool';
const temporaryRoots: string[] = [];

afterEach(async () => {
  await clearBackendPluginClisForTests();
  await Promise.all(temporaryRoots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

async function createConversationRoot(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-plugin-cli-tool-'));
  temporaryRoots.push(root);
  return root;
}

function registerCli(cli: BackendPluginCliContribution): BackendPluginCliRegistration {
  const registration = { pluginId: 'slides', cli };
  activateDesiredBackendPluginClis([registration]);
  return registration;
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
      rootAgentRunId: CommandAgentRunIdSchema.parse('run_plugin_cli_tool'),
      capturedAtMs: 10,
    }),
  } as const;
}

/** 与真实组合根相同：工具 → 工具运行时 → 共用执行核心 → 已启用插件命令。 */
function createHarness(input: {
  readonly conversationRoot: string;
  readonly registration?: BackendPluginCliRegistration;
  readonly permission?: ReturnType<typeof permissionContext>;
  readonly abortSignal?: AbortSignal;
  /** 运行登记时记下的外部发件人；默认是没报名称的 Linnya CLI。 */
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
  const diagnostics: Parameters<PluginCliToolDiagnosticPort['recordUnexpectedFailure']>[0][] = [];
  const internalDataContext = Object.freeze({ databaseService: Object.freeze({ getDb: () => 'workspace-db' }) });
  const runtime = createPluginCliToolRuntime({
    dependencies: {
      resolveCli: pluginId => (input.registration?.pluginId === pluginId ? input.registration : undefined),
      internalDataContext,
      readConversationProjectId: async conversationId => (conversationId === CONVERSATION_ID ? 'project-1' : null),
    },
    conversationAdmission: admission,
    readExternalSender: runId => (runId === 'run_plugin_cli_tool'
      ? input.externalSender === undefined ? { entry: 'linnya_cli' } : input.externalSender
      : null),
    diagnostics: { recordUnexpectedFailure: failure => diagnostics.push(failure) },
    createInvocationId: () => 'invocation-1',
    createCorrelationId: () => 'correlation-1',
  });
  const context: ToolContext = {
    conversationId: CONVERSATION_ID,
    runId: RunIdSchema.parse('run_plugin_cli_tool'),
    parentToolCallId: ToolCallIdSchema.parse('call_plugin_cli_tool'),
    commandRunPermission: input.permission ?? permissionContext(),
    pluginCliToolRuntime: runtime,
    ...(input.abortSignal ? { abortSignal: input.abortSignal } : {}),
  };
  return {
    context,
    admissions,
    diagnostics,
    internalDataContext,
    run: (args: Record<string, unknown>) => new PluginCliTool().run(args, context),
  };
}

// 结果必须符合 schemas 里的共享合同：linnya 命令行与界面工具卡按同一份合同读取。
function parseData(output: string): PluginCliToolResultData {
  return PluginCliToolStructuredResultSchema.parse(JSON.parse(output)).data;
}

describe('plugin_cli 工具：外部命令行调用已启用插件的命令', () => {
  it('只有原 Host 单次写调用能提前交付最终输出，命令本身不会因此被重试', async () => {
    const returned = vi.fn();
    const offered: boolean[] = [];
    const reply = { exitCode: 0, stdout: 'original durable receipt', stderr: '' };
    const registration = registerCli({
      prepare: () => ({
        status: 'ready',
        plan: {
          access: {
            internalDataAccess: 'write', conversationFiles: 'none', externalFiles: 'denied',
            network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
          },
          async execute(context) {
            offered.push(Boolean(context.deliverCommittedResult));
            context.deliverCommittedResult?.(reply);
            return reply;
          },
        },
      }),
    });
    const harness = createHarness({ conversationRoot: await createConversationRoot(), registration });
    const args = { plugin_id: registration.pluginId, argv: ['save'] };
    const callId = ToolCallIdSchema.parse('call_plugin_cli_tool');
    const receipts = { prepare: vi.fn(), commit: vi.fn(), returned };
    harness.context.toolResultReceipts = receipts;

    harness.context.authorizedHostToolCall = { toolName: 'plugin_cli', toolCallId: callId };
    await harness.run(args);
    harness.context.authorizedHostToolCall = {
      toolName: 'plugin_cli', toolCallId: ToolCallIdSchema.parse('other-call'), resultReceiver: 'host_caller',
    };
    await harness.run(args);
    harness.context.authorizedHostToolCall = { toolName: 'plugin_cli', toolCallId: callId, resultReceiver: 'host_caller' };
    const output = await harness.run(args);
    expect(offered).toEqual([false, false, true]);
    expect(returned.mock.calls).toEqual([[callId, 'plugin_cli', output]]);
    expect(receipts.prepare).not.toHaveBeenCalled();
    expect(receipts.commit).not.toHaveBeenCalled();
  });

  it('在会话工作目录内执行插件命令，结果只带 conversation: 定位符', async () => {
    const conversationRoot = await createConversationRoot();
    const execute = vi.fn();
    const registration = registerCli({
      prepare(prepareInput) {
        expect(prepareInput.argv).toEqual(['render', '--presentation', 'deck-1']);
        expect(prepareInput.conversationRoot).toBe(conversationRoot);
        expect(prepareInput.invocationId).toBe('call_plugin_cli_tool_cli_invocation-1');
        return {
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
            execute: async context => {
              await execute(context);
              // 插件只拿到 conversationRoot，把产物写在会话目录并回报 conversation: 定位符。
              await fsp.mkdir(path.join(conversationRoot, 'slides-renders'), { recursive: true });
              await fsp.writeFile(path.join(conversationRoot, 'slides-renders', 'slide-01.jpg'), 'jpeg');
              return {
                exitCode: 0,
                stdout: '{"slides":[{"slideNumber":1,"locator":"conversation:/slides-renders/slide-01.jpg"}]}\n',
                stderr: '',
              };
            },
          },
        };
      },
    });
    const harness = createHarness({ conversationRoot, registration });

    const data = parseData(await harness.run({ plugin_id: 'slides', argv: ['render', '--presentation', 'deck-1'] }));

    expect(harness.admissions).toEqual([CONVERSATION_ID]);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({
      conversationId: CONVERSATION_ID,
      agentRunId: 'run_plugin_cli_tool',
      projectId: 'project-1',
      hostContext: harness.internalDataContext,
    }));
    expect(execute.mock.calls[0]?.[0]).not.toHaveProperty('inference');
    expect(data).toEqual({
      plugin_id: 'slides',
      argv: ['render', '--presentation', 'deck-1'],
      exit_code: 0,
      stdout: '{"slides":[{"slideNumber":1,"locator":"conversation:/slides-renders/slide-01.jpg"}]}\n',
      stderr: '',
    });
    // 本机绝对路径只在后端流转，不进入会落库、会进前端的工具结果。
    expect(JSON.stringify(data)).not.toContain(conversationRoot);
    await expect(fsp.readFile(path.join(conversationRoot, 'slides-renders', 'slide-01.jpg'), 'utf8')).resolves.toBe('jpeg');
  });

  it('输入文件先写进会话目录的 inputs/，插件按 conversation:/ 读到；执行者名称随调用交给插件', async () => {
    const conversationRoot = await createConversationRoot();
    await fsp.mkdir(path.join(conversationRoot, 'inputs'));
    await fsp.writeFile(path.join(conversationRoot, 'inputs', 'batch.json'), '[{"old":true}]');
    const seen: { text?: string; sender?: unknown } = {};
    const registration = registerCli({
      prepare(prepareInput) {
        expect(prepareInput.argv).toEqual(['apply', '--ops-file', 'conversation:/inputs/batch.json']);
        return {
          status: 'ready',
          plan: {
            access: {
              internalDataAccess: 'write',
              conversationFiles: 'read',
              externalFiles: 'denied',
              network: 'denied',
              guiControl: 'denied',
              localIpcControl: 'denied',
            },
            execute: async context => {
              seen.text = await fsp.readFile(path.join(conversationRoot, 'inputs', 'batch.json'), 'utf8');
              seen.sender = context.externalSender;
              return { exitCode: 0, stdout: '{"ok":true}\n', stderr: '' };
            },
          },
        };
      },
    });
    const harness = createHarness({
      conversationRoot,
      registration,
      externalSender: { entry: 'linnya_cli', name: 'Claude Code' },
    });

    await harness.run({
      plugin_id: 'slides',
      argv: ['apply', '--ops-file', 'conversation:/inputs/batch.json'],
      input_files: [{ name: 'batch.json', text: '[{"op":"add","text":"新卡"}]' }, { name: 'note.md', text: '# 说明' }],
    });

    // 同名整份替换，插件读到的是这次交来的内容；其他输入并排写入，不留临时文件。
    expect(seen.text).toBe('[{"op":"add","text":"新卡"}]');
    expect(seen.sender).toEqual({ entry: 'linnya_cli', name: 'Claude Code' });
    expect((await fsp.readdir(path.join(conversationRoot, 'inputs'))).sort()).toEqual(['batch.json', 'note.md']);
  });

  it('只读档的运行不能交输入文件，拒绝发生在写盘与插件执行之前', async () => {
    const conversationRoot = await createConversationRoot();
    const execute = vi.fn();
    const registration = registerCli({
      prepare: () => ({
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
          execute,
        },
      }),
    });
    const harness = createHarness({ conversationRoot, registration, permission: permissionContext({ level: 'read_only' }) });

    await expect(harness.run({
      plugin_id: 'slides',
      argv: ['read'],
      input_files: [{ name: 'batch.json', text: '[]' }],
    })).rejects.toThrow(/permission_denied .*Writing input files requires write access/u);
    expect(execute).not.toHaveBeenCalled();
    await expect(fsp.access(path.join(conversationRoot, 'inputs'))).rejects.toThrow();
  });

  it('输入文件名只能是普通文件名，带目录的在进入会话目录准入前就是参数错误', async () => {
    const conversationRoot = await createConversationRoot();
    const prepare = vi.fn();
    const harness = createHarness({ conversationRoot, registration: registerCli({ prepare }) });

    for (const name of ['../escape.json', 'nested/batch.json', '.hidden', '..']) {
      await expect(harness.run({ plugin_id: 'slides', argv: [], input_files: [{ name, text: '' }] }))
        .rejects.toThrow(/plugin_cli input_files\.0\.name: input file name must be a plain file name/u);
    }
    await expect(harness.run({
      plugin_id: 'slides',
      argv: [],
      input_files: [{ name: 'a.json', text: '' }, { name: 'a.json', text: '' }],
    })).rejects.toThrow(/input file names must be unique/u);
    expect(harness.admissions).toEqual([]);
    expect(prepare).not.toHaveBeenCalled();
    expect(await fsp.readdir(conversationRoot)).toEqual([]);
  });

  it('inputs/ 被换成指向会话目录外的链接时不写入，异常只进宿主诊断', async () => {
    const conversationRoot = await createConversationRoot();
    const outside = await createConversationRoot();
    await fsp.symlink(outside, path.join(conversationRoot, 'inputs'));
    const execute = vi.fn();
    const registration = registerCli({
      prepare: () => ({
        status: 'ready',
        plan: {
          access: {
            internalDataAccess: 'none',
            conversationFiles: 'read',
            externalFiles: 'denied',
            network: 'denied',
            guiControl: 'denied',
            localIpcControl: 'denied',
          },
          execute,
        },
      }),
    });
    const harness = createHarness({ conversationRoot, registration });

    await expect(harness.run({ plugin_id: 'slides', argv: ['apply'], input_files: [{ name: 'batch.json', text: '[]' }] }))
      .rejects.toThrow(/runtime_failure .*Reference: correlation-1/u);
    expect(execute).not.toHaveBeenCalled();
    expect(await fsp.readdir(outside)).toEqual([]);
    expect(harness.diagnostics).toEqual([expect.objectContaining({ stage: 'write_input_files' })]);
  });

  it('内部数据访问关闭时，在打开数据库之前拒绝', async () => {
    const conversationRoot = await createConversationRoot();
    const execute = vi.fn();
    const registration = registerCli({
      prepare: () => ({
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
          execute,
        },
      }),
    });
    const harness = createHarness({
      conversationRoot,
      registration,
      permission: permissionContext({ internalDataAccess: 'denied' }),
    });

    await expect(harness.run({ plugin_id: 'slides', argv: ['inspect', '--presentation', 'deck-1'] }))
      .rejects.toThrow(/permission_denied .*Internal Linnya data access is disabled for this run/u);
    expect(execute).not.toHaveBeenCalled();
  });

  it('只读档的运行不能执行会写对话文件的命令', async () => {
    const conversationRoot = await createConversationRoot();
    const execute = vi.fn();
    const registration = registerCli({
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
          execute,
        },
      }),
    });
    const harness = createHarness({ conversationRoot, registration, permission: permissionContext({ level: 'read_only' }) });

    await expect(harness.run({ plugin_id: 'slides', argv: ['export', '--presentation', 'deck-1'] }))
      .rejects.toThrow(/requires write access, but this run is read-only/u);
    expect(execute).not.toHaveBeenCalled();
  });

  it('申报了模型操作的命令被拒绝，外部命令行的运行不调用 Linnya 的模型', async () => {
    const conversationRoot = await createConversationRoot();
    const execute = vi.fn();
    const registration = registerCli({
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
          execute,
        },
      }),
    });
    const harness = createHarness({ conversationRoot, registration });

    await expect(harness.run({ plugin_id: 'slides', argv: ['summarize'] }))
      .rejects.toThrow(/uses Linnya models/u);
    expect(execute).not.toHaveBeenCalled();
  });

  it('插件命令非零退出时以工具错误返回 stderr；未启用的插件报不可用', async () => {
    const conversationRoot = await createConversationRoot();
    const registration = registerCli({
      prepare: () => ({
        status: 'completed',
        result: { exitCode: 2, stdout: '', stderr: 'slides.cli.invalid_arguments: Unknown command\n' },
      }),
    });
    const harness = createHarness({ conversationRoot, registration });

    await expect(harness.run({ plugin_id: 'slides', argv: ['bogus'] }))
      .rejects.toThrow(/exited with code 2:\nslides\.cli\.invalid_arguments: Unknown command/u);
    await expect(harness.run({ plugin_id: 'canvas', argv: ['--help'] }))
      .rejects.toThrow(/plugin_unavailable .*Plugin CLI is unavailable/u);
  });

  it('未知异常只给关联号，异常正文进宿主诊断', async () => {
    const conversationRoot = await createConversationRoot();
    const registration = registerCli({
      prepare: () => ({
        status: 'ready',
        plan: {
          access: {
            internalDataAccess: 'none',
            conversationFiles: 'none',
            externalFiles: 'denied',
            network: 'denied',
            guiControl: 'denied',
            localIpcControl: 'denied',
          },
          execute: async () => {
            throw new Error('secret database path /private-data/workspace.sqlite');
          },
        },
      }),
    });
    const harness = createHarness({ conversationRoot, registration });

    const failure = harness.run({ plugin_id: 'slides', argv: ['fonts', 'list'] });
    await expect(failure).rejects.toThrow(/runtime_failure .*Reference: correlation-1/u);
    await expect(failure).rejects.not.toThrow(/secret database path/u);
    expect(harness.diagnostics).toEqual([expect.objectContaining({
      correlationId: 'correlation-1',
      stage: 'execute',
      toolCallId: 'call_plugin_cli_tool',
      pluginId: 'slides',
    })]);
  });

  it('工具调用被停止时取消插件命令', async () => {
    const conversationRoot = await createConversationRoot();
    const abortController = new AbortController();
    const registration = registerCli({
      prepare: () => ({
        status: 'ready',
        plan: {
          access: {
            internalDataAccess: 'none',
            conversationFiles: 'none',
            externalFiles: 'denied',
            network: 'denied',
            guiControl: 'denied',
            localIpcControl: 'denied',
          },
          execute: context => new Promise((_resolve, reject) => {
            context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true });
            abortController.abort(new Error('run stopped'));
          }),
        },
      }),
    });
    const harness = createHarness({ conversationRoot, registration, abortSignal: abortController.signal });

    await expect(harness.run({ plugin_id: 'slides', argv: ['render', '--presentation', 'deck-1'] }))
      .rejects.toThrow(/cancelled/u);
  });

  it('用户停用插件时：进行中的命令被取消并等它收尾，停用后拒绝新调用，重新启用后恢复', async () => {
    const conversationRoot = await createConversationRoot();
    const executed = vi.fn();
    let markStarted: () => void = () => {};
    const started = new Promise<void>(resolve => {
      markStarted = resolve;
    });
    let cleanedUp = false;
    const cli: BackendPluginCliContribution = {
      prepare: () => ({
        status: 'ready',
        plan: {
          access: {
            internalDataAccess: 'none',
            conversationFiles: 'none',
            externalFiles: 'denied',
            network: 'denied',
            guiControl: 'denied',
            localIpcControl: 'denied',
          },
          execute: context => {
            executed();
            if (executed.mock.calls.length > 1) return Promise.resolve({ exitCode: 0, stdout: '{}\n', stderr: '' });
            return new Promise((_resolve, reject) => {
              context.signal.addEventListener('abort', () => {
                // 插件收到取消后先收尾（例如删掉写了一半的导出文件），停用流程要等到这里结束。
                setTimeout(() => {
                  cleanedUp = true;
                  reject(context.signal.reason);
                }, 10);
              }, { once: true });
              markStarted();
            });
          },
        },
      }),
    };
    const registration = registerCli(cli);
    const harness = createHarness({ conversationRoot, registration });

    const running = harness.run({ plugin_id: 'slides', argv: ['export', '--presentation', 'deck-1'] });
    await started;
    await deactivateStaleBackendPluginClis([]);
    expect(cleanedUp).toBe(true);
    await expect(running).rejects.toThrow(/cancelled/u);

    await expect(harness.run({ plugin_id: 'slides', argv: ['export', '--presentation', 'deck-1'] }))
      .rejects.toThrow(/plugin_unavailable/u);
    expect(executed).toHaveBeenCalledTimes(1);

    activateDesiredBackendPluginClis([registration]);
    const output = await harness.run({ plugin_id: 'slides', argv: ['export', '--presentation', 'deck-1'] });
    expect(parseData(output).exit_code).toBe(0);
    expect(executed).toHaveBeenCalledTimes(2);
  });

  it('参数沿用 Shell 桥的上限：插件 ID 与参数格式不合法时在执行前拒绝', async () => {
    const conversationRoot = await createConversationRoot();
    const harness = createHarness({ conversationRoot });

    await expect(harness.run({ plugin_id: 'Slides', argv: [] })).rejects.toThrow(/plugin_cli plugin_id/u);
    await expect(harness.run({ plugin_id: 'slides', argv: ['a\0b'] })).rejects.toThrow(/NUL/u);
    expect(harness.admissions).toEqual([]);
  });

  it('stageConversationFile 复用外层已获取的会话目录 admission，不会在非可重入锁上死锁', async () => {
    const conversationRoot = await createConversationRoot();
    const temporaryDirectory = path.join(conversationRoot, 'temp-stage');
    await fsp.mkdir(temporaryDirectory, { recursive: true });
    let admissionCount = 0;
    const activeConversations = new Set<string>();
    const nonReentrantAdmission: ConversationWorkDirectoryAdmissionPort = {
      async withAdmission(request, admitted) {
        const key = String(request.conversationId);
        if (activeConversations.has(key)) {
          throw new Error(`Re-entrant admission deadlock detected for ${key}`);
        }
        admissionCount += 1;
        activeConversations.add(key);
        try {
          return await admitted({
            identity: deriveConversationWorkDirectoryIdentity(CONVERSATION_ID),
            absolutePath: conversationRoot,
            status: 'existing',
          });
        } finally {
          activeConversations.delete(key);
        }
      },
    };

    const registration = registerCli({
      prepare: () => ({
        status: 'ready',
        plan: {
          access: {
            internalDataAccess: 'none',
            conversationFiles: 'read',
            externalFiles: 'denied',
            network: 'denied',
            guiControl: 'denied',
            localIpcControl: 'denied',
          },
          async execute(context) {
            const staged = await context.stageConversationFile?.('conversation:/inputs/batch.json');
            if (!staged) throw new Error('Expected stageConversationFile');
            const body = await fsp.readFile(staged.file.path, 'utf8');
            return { exitCode: 0, stdout: body, stderr: '' };
          },
        },
      }),
    });

    const runtime = createPluginCliToolRuntime({
      dependencies: {
        resolveCli: pluginId => (pluginId === registration.pluginId ? registration : undefined),
        internalDataContext: Object.freeze({}),
        createConversationInput: ({ conversationId, signal, admittedRoot }) =>
          createConversationFileInputSession({
            conversationId,
            signal,
            admission: nonReentrantAdmission,
            temporaryDirectory,
            ...(admittedRoot !== undefined ? { admittedRoot } : {}),
          }),
      },
      conversationAdmission: nonReentrantAdmission,
      readExternalSender: () => ({ entry: 'linnya_cli' }),
      diagnostics: { recordUnexpectedFailure: failure => { throw failure.error; } },
      createInvocationId: () => 'invocation-nonreentrant',
      createCorrelationId: () => 'correlation-nonreentrant',
    });

    const output = await new PluginCliTool().run(
      {
        plugin_id: 'slides',
        argv: ['apply'],
        input_files: [{ name: 'batch.json', text: '{"ok":true}\n' }],
      },
      {
        conversationId: CONVERSATION_ID,
        runId: RunIdSchema.parse('run_plugin_cli_tool'),
        parentToolCallId: ToolCallIdSchema.parse('call_plugin_cli_tool'),
        commandRunPermission: permissionContext(),
        pluginCliToolRuntime: runtime,
      },
    );
    expect(parseData(output)).toMatchObject({ exit_code: 0, stdout: '{"ok":true}\n' });
    expect(admissionCount).toBe(1);
  });
});
