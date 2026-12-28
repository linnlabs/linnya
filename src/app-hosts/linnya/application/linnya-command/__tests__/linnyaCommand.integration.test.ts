import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import {
  LINNYA_COMMAND_TOOL_NAME,
  LinnyaCommandToolStructuredResultSchema,
  readLinnyaCommandExitCode,
  type ConversationExternalSender,
} from '@app/schemas';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import type {
  BackendPluginCliAccessPlan,
  BackendPluginCliContribution,
  BackendPluginCliExecutionContext,
  BackendPluginCliInputFile,
  BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCommandRunPermissionSnapshot } from 'src/domains/commands/features/permission-settings';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { createConversationFileInputSession } from 'src/app-hosts/linnya/adapters/plugin-file-input';
import { readToolExecutionErrorCode } from 'src/app-hosts/linnya/adapters/tools/functions/readToolExecutionErrorCode';
import { getBuiltinAgentDefinitions } from 'src/app-hosts/linnya/agent-registry/builtin/builtin-agent-definitions';
import { LinnyaCommandTool } from 'src/tools/commands/linnya_command';
import type { ToolContext } from 'src/tools/types';
import type { ConversationWorkDirectoryAdmissionPort } from '../../conversation-lifecycle';
import {
  activateDesiredBackendPluginClis,
  clearBackendPluginClisForTests,
  deactivateStaleBackendPluginClis,
} from '../../../plugin-registry/pluginCliInvocationRuntime';
import type { BackendPluginCliRegistration } from '../../../plugin-registry/registry';
import { createLinnyaCommandRuntime, type LinnyaCommandDiagnosticPort } from '..';

const CONVERSATION_ID = 'conversation-linnya-command';
const RUN_ID = 'run_linnya_command';
const CALL_ID = 'call_linnya_command';
const temporaryRoots: string[] = [];

afterEach(async () => {
  await clearBackendPluginClisForTests();
  await Promise.all(temporaryRoots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

async function createConversationRoot(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-command-'));
  temporaryRoots.push(root);
  return root;
}

function access(plan: Partial<BackendPluginCliAccessPlan> = {}): BackendPluginCliAccessPlan {
  return {
    internalDataAccess: 'none', conversationFiles: 'none', externalFiles: 'denied',
    network: 'denied', guiControl: 'denied', localIpcControl: 'denied', ...plan,
  };
}

function ready(
  execute: (context: BackendPluginCliExecutionContext) => Promise<BackendPluginCliResult>,
  plan: Partial<BackendPluginCliAccessPlan> = {},
  inputFiles?: readonly BackendPluginCliInputFile[],
): BackendPluginCliContribution {
  return { prepare: () => ({ status: 'ready', plan: { access: access(plan), execute, ...(inputFiles ? { inputFiles } : {}) } }) };
}

const succeed = async () => ({ exitCode: 0, stdout: 'ran\n', stderr: '' });

function registerSlides(cli: BackendPluginCliContribution): BackendPluginCliRegistration {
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
      rootAgentRunId: CommandAgentRunIdSchema.parse(RUN_ID),
      capturedAtMs: 10,
    }),
  } as const;
}

const unusedCoreCli: BackendPluginCliContribution = {
  prepare: ({ argv }) => ({ status: 'completed', result: { exitCode: 2, stdout: '', stderr: `core: ${argv.join(' ')}\n` } }),
};

/** 与真实组合根相同：工具 → 命令运行时 → 共用执行规则 → 内建命令或已启用插件的命令。 */
async function createHarness(input: {
  readonly slides?: BackendPluginCliContribution;
  readonly coreCli?: BackendPluginCliContribution;
  readonly permission?: ReturnType<typeof permissionContext>;
  readonly abortSignal?: AbortSignal;
  readonly externalSender?: ConversationExternalSender;
  readonly admission?: (root: string) => ConversationWorkDirectoryAdmissionPort;
  readonly conversationInput?: Parameters<typeof createLinnyaCommandRuntime>[0]['dependencies']['createConversationInput'];
} = {}) {
  const conversationRoot = await createConversationRoot();
  const registration = input.slides ? registerSlides(input.slides) : undefined;
  const admissions: string[] = [];
  const diagnostics: Parameters<LinnyaCommandDiagnosticPort['recordUnexpectedFailure']>[0][] = [];
  const internalDataContext = Object.freeze({ databaseService: Object.freeze({ getDb: () => 'workspace-db' }) });
  const runtime = createLinnyaCommandRuntime({
    dependencies: {
      coreCli: input.coreCli ?? unusedCoreCli,
      resolveCli: pluginId => (registration?.pluginId === pluginId ? registration : undefined),
      internalDataContext,
      readConversationProjectId: async conversationId => (conversationId === CONVERSATION_ID ? 'project-1' : null),
      ...(input.conversationInput ? { createConversationInput: input.conversationInput } : {}),
    },
    conversationAdmission: input.admission?.(conversationRoot) ?? {
      async withAdmission(request, admitted) {
        admissions.push(String(request.conversationId));
        return admitted({
          identity: deriveConversationWorkDirectoryIdentity(CONVERSATION_ID),
          absolutePath: conversationRoot,
          status: 'existing',
        });
      },
    },
    readExternalSender: runId => (runId === RUN_ID ? input.externalSender ?? { entry: 'linnya_cli' } : null),
    diagnostics: { recordUnexpectedFailure: failure => diagnostics.push(failure) },
    createInvocationId: () => 'invocation-1',
    createCorrelationId: () => 'correlation-1',
  });
  const context: ToolContext = {
    conversationId: CONVERSATION_ID,
    runId: RunIdSchema.parse(RUN_ID),
    parentToolCallId: ToolCallIdSchema.parse(CALL_ID),
    commandRunPermission: input.permission ?? permissionContext(),
    linnyaCommandRuntime: runtime,
    ...(input.abortSignal ? { abortSignal: input.abortSignal } : {}),
  };
  const run = (argv: readonly string[], inputFiles?: readonly { readonly name: string; readonly text: string }[]) =>
    new LinnyaCommandTool().run({ argv, ...(inputFiles ? { input_files: inputFiles } : {}) }, context);
  return {
    context,
    registration,
    conversationRoot,
    admissions,
    diagnostics,
    internalDataContext,
    check: runtime.check,
    run,
    /** 命令没做成时终端拿到的两样东西：失败文字与命令自己的退出码。 */
    fail: (argv: readonly string[], inputFiles?: Parameters<typeof run>[1]) => run(argv, inputFiles).then(
      () => { throw new Error('Expected the command to fail'); },
      (error: unknown) => ({
        message: error instanceof Error ? error.message : String(error),
        exitCode: readLinnyaCommandExitCode(readToolExecutionErrorCode(error)),
      }),
    ),
  };
}

// 结果必须符合 schemas 里的共享合同：终端与界面工具卡按同一份合同读取。
const parseData = (output: string) => LinnyaCommandToolStructuredResultSchema.parse(JSON.parse(output)).data;

describe('运行前核对：不需要对话，也不执行', () => {
  it('帮助和写错的参数当场有结果；能运行的列出要读的文件', async () => {
    const execute = vi.fn(succeed);
    const harness = await createHarness({
      slides: {
        prepare: ({ argv }) => argv[0] === '--help'
          ? { status: 'completed', result: { exitCode: 0, stdout: 'slides help\n', stderr: '' } }
          : { status: 'ready', plan: { access: access({ internalDataAccess: 'write' }), execute, inputFiles: [{ option: '--file', path: '/tmp/a.json' }] } },
      },
    });

    expect(harness.check(['slides', '--help'])).toEqual({ status: 'finished', result: { exitCode: 0, stdout: 'slides help\n', stderr: '' } });
    expect(harness.check(['slides', 'apply', '--file', '/tmp/a.json']))
      .toEqual({ status: 'runnable', inputFiles: [{ option: '--file', path: '/tmp/a.json' }] });
    // 不是插件的词交给内建命令，由它说明这个命令为什么不能用。
    expect(harness.check(['canvas', 'read'])).toEqual({ status: 'finished', result: { exitCode: 2, stdout: '', stderr: 'core: canvas read\n' } });
    expect(execute).not.toHaveBeenCalled();
    expect(harness.admissions).toEqual([]);
  });

  it('要用模型的命令说明改由 Linnya Agent 运行；绕过核对直接执行时同样拒绝', async () => {
    const execute = vi.fn(succeed);
    const harness = await createHarness({ slides: ready(execute, { internalDataAccess: 'write', hostInference: ['text'] }) });

    expect(harness.check(['slides', 'summarize'])).toMatchObject({
      status: 'finished',
      result: { exitCode: 69, stderr: expect.stringContaining('linnya send "<what you need>" --project ID') },
    });
    expect(await harness.fail(['slides', 'summarize'])).toMatchObject({ exitCode: 77, message: expect.stringContaining('uses the models configured in Linnya') });
    expect(execute).not.toHaveBeenCalled();
  });

  it('参数放不下时说明上限；插件停用期间说明稍后再试', async () => {
    const harness = await createHarness({ slides: ready(succeed) });
    const refused = (argv: readonly string[]) => {
      const checked = harness.check(argv);
      return checked.status === 'finished' ? checked.result : undefined;
    };
    expect(harness.check(['slides', 'a'.repeat(4096)])).toEqual({ status: 'runnable', inputFiles: [] });
    expect(refused(['slides', 'a'.repeat(4097)])).toEqual({
      exitCode: 2, stdout: '', stderr: 'invalid_arguments: One argument can have at most 4096 characters. Put long input in a file.\n',
    });
    expect(refused(Array.from({ length: 65 }, () => 'x'))?.stderr).toContain('A command can have at most 64 arguments.');
    expect(refused(['slides', 'a\0b'])?.stderr).toContain('NUL');

    await deactivateStaleBackendPluginClis([]);
    expect(refused(['slides', 'read'])).toEqual({
      exitCode: 69, stdout: '', stderr: 'plugin_unavailable: Plugin slides is being updated or turned off. Try again in a moment.\n',
    });
  });

  it('命令解析参数时意外出错：结果只给关联号，异常正文进宿主诊断', async () => {
    const harness = await createHarness({ slides: { prepare: () => { throw new Error('unexpected parser state'); } } });
    expect(harness.check(['slides', 'read'])).toEqual({
      status: 'finished',
      result: { exitCode: 70, stdout: '', stderr: 'runtime_failure: The command failed unexpectedly. Reference: correlation-1.\n' },
    });
    expect(harness.diagnostics).toEqual([
      { correlationId: 'correlation-1', stage: 'check', command: 'slides', error: new Error('unexpected parser state') },
    ]);
  });
});

describe('在对话里运行', () => {
  it('只有原 Host 单次写调用能提前交付最终输出，命令本身不会因此被重试', async () => {
    const returned = vi.fn();
    const offered: boolean[] = [];
    const reply = { exitCode: 0, stdout: 'original durable receipt', stderr: '' };
    const harness = await createHarness({
      slides: ready(async context => {
        offered.push(Boolean(context.deliverCommittedResult));
        context.deliverCommittedResult?.(reply);
        return reply;
      }, { internalDataAccess: 'write' }),
    });
    const callId = ToolCallIdSchema.parse(CALL_ID);
    const receipts = { prepare: vi.fn(), commit: vi.fn(), returned };
    harness.context.toolResultReceipts = receipts;

    harness.context.authorizedHostToolCall = { toolName: LINNYA_COMMAND_TOOL_NAME, toolCallId: callId };
    await harness.run(['slides', 'save']);
    harness.context.authorizedHostToolCall = {
      toolName: LINNYA_COMMAND_TOOL_NAME, toolCallId: ToolCallIdSchema.parse('other-call'), resultReceiver: 'host_caller',
    };
    await harness.run(['slides', 'save']);
    harness.context.authorizedHostToolCall = { toolName: LINNYA_COMMAND_TOOL_NAME, toolCallId: callId, resultReceiver: 'host_caller' };
    const output = await harness.run(['slides', 'save']);
    expect(offered).toEqual([false, false, true]);
    expect(returned.mock.calls).toEqual([[callId, LINNYA_COMMAND_TOOL_NAME, output]]);
    expect(receipts.prepare).not.toHaveBeenCalled();
    expect(receipts.commit).not.toHaveBeenCalled();
  });

  it('插件只收到自己的参数，在会话工作目录内执行，结果只带 conversation: 定位符', async () => {
    const executed = vi.fn();
    const prepared = vi.fn();
    const stdout = '{"slides":[{"slideNumber":1,"locator":"conversation:/slides-renders/slide-01.jpg"}]}\n';
    const harness = await createHarness({
      slides: {
        prepare(input) {
          prepared(input);
          return {
            status: 'ready',
            plan: {
              access: access({ internalDataAccess: 'required', conversationFiles: 'write' }),
              async execute(context) {
                executed(context);
                await fsp.mkdir(path.join(input.conversationRoot, 'slides-renders'));
                await fsp.writeFile(path.join(input.conversationRoot, 'slides-renders', 'slide-01.jpg'), 'jpeg');
                return { exitCode: 0, stdout, stderr: '' };
              },
            },
          };
        },
      },
    });

    const argv = ['slides', 'render', '--presentation', 'deck-1'];
    const data = parseData(await harness.run(argv));

    expect(prepared).toHaveBeenCalledWith({
      argv: ['render', '--presentation', 'deck-1'],
      conversationRoot: harness.conversationRoot,
      invocationId: `${CALL_ID}_cli_invocation-1`,
    });
    expect(harness.admissions).toEqual([CONVERSATION_ID]);
    expect(executed).toHaveBeenCalledWith(expect.objectContaining({
      conversationId: CONVERSATION_ID, agentRunId: RUN_ID, projectId: 'project-1', hostContext: harness.internalDataContext,
    }));
    expect(executed.mock.calls[0]?.[0]).not.toHaveProperty('inference');
    expect(data).toEqual({ argv, exit_code: 0, stdout, stderr: '' });
    // 本机绝对路径只在后端流转，不进入会落库、会进前端的工具结果。
    expect(JSON.stringify(data)).not.toContain(harness.conversationRoot);
    await expect(fsp.readFile(path.join(harness.conversationRoot, 'slides-renders', 'slide-01.jpg'), 'utf8')).resolves.toBe('jpeg');
  });

  it('输入文件先写进会话目录的 inputs/，执行者名称随调用交给插件', async () => {
    const seen: { text?: string; sender?: unknown } = {};
    const holder: { root?: string } = {};
    const harness = await createHarness({
      slides: ready(async context => {
        seen.text = await fsp.readFile(path.join(holder.root ?? '', 'inputs', 'batch.json'), 'utf8');
        seen.sender = context.externalSender;
        return succeed();
      }, { internalDataAccess: 'write', conversationFiles: 'read' }),
      externalSender: { entry: 'linnya_cli', name: 'Claude Code' },
    });
    holder.root = harness.conversationRoot;
    const inputs = path.join(harness.conversationRoot, 'inputs');
    await fsp.mkdir(inputs);
    await fsp.writeFile(path.join(inputs, 'batch.json'), '[{"old":true}]');

    await harness.run(['slides', 'apply', '--ops-file', 'inputs/batch.json'], [
      { name: 'batch.json', text: '[{"op":"add","text":"新卡"}]' }, { name: 'note.md', text: '# 说明' },
    ]);

    // 同名整份替换，插件读到的是这次交来的内容；其他输入并排写入，不留临时文件。
    expect(seen).toEqual({ text: '[{"op":"add","text":"新卡"}]', sender: { entry: 'linnya_cli', name: 'Claude Code' } });
    expect((await fsp.readdir(inputs)).sort()).toEqual(['batch.json', 'note.md']);
  });

  it('只读档的运行不能交输入文件，拒绝发生在写盘与命令执行之前', async () => {
    const execute = vi.fn(succeed);
    const harness = await createHarness({
      slides: ready(execute, { internalDataAccess: 'required' }),
      permission: permissionContext({ level: 'read_only' }),
    });

    expect(await harness.fail(['slides', 'read'], [{ name: 'batch.json', text: '[]' }]))
      .toMatchObject({ exitCode: 77, message: expect.stringMatching(/^permission_denied: .*this run is read-only/u) });
    expect(execute).not.toHaveBeenCalled();
    await expect(fsp.access(path.join(harness.conversationRoot, 'inputs'))).rejects.toThrow();
  });

  it('输入文件名只能是普通文件名，不合法的在进入会话目录之前就是参数错误', async () => {
    const prepare = vi.fn();
    const harness = await createHarness({ slides: { prepare } });

    for (const name of ['../escape.json', 'nested/batch.json', '.hidden', '..']) {
      await expect(harness.run(['slides'], [{ name, text: '' }])).rejects.toThrow(/input_files\.0\.name: must be a plain file name/u);
    }
    await expect(harness.run(['slides'], [{ name: 'a.json', text: '' }, { name: 'a.json', text: '' }]))
      .rejects.toThrow(/file names must be unique/u);
    expect(harness.admissions).toEqual([]);
    expect(prepare).not.toHaveBeenCalled();
    expect(await fsp.readdir(harness.conversationRoot)).toEqual([]);
  });

  it('inputs/ 被换成指向会话目录外的链接时不写入，异常只进宿主诊断', async () => {
    const outside = await createConversationRoot();
    const execute = vi.fn(succeed);
    const harness = await createHarness({ slides: ready(execute, { conversationFiles: 'read' }) });
    await fsp.symlink(outside, path.join(harness.conversationRoot, 'inputs'));

    expect(await harness.fail(['slides', 'apply'], [{ name: 'batch.json', text: '[]' }])).toEqual({
      exitCode: 70, message: 'runtime_failure: The command failed unexpectedly. Reference: correlation-1.',
    });
    expect(execute).not.toHaveBeenCalled();
    expect(await fsp.readdir(outside)).toEqual([]);
    expect(harness.diagnostics).toEqual([expect.objectContaining({ stage: 'write_input_files', command: 'slides' })]);
  });

  it('内部数据访问关闭时，在打开数据库之前拒绝', async () => {
    const execute = vi.fn(succeed);
    const harness = await createHarness({
      slides: ready(execute, { internalDataAccess: 'required' }),
      permission: permissionContext({ internalDataAccess: 'denied' }),
    });
    expect(await harness.fail(['slides', 'inspect']))
      .toMatchObject({ exitCode: 77, message: expect.stringContaining('Internal Linnya data access is disabled for this run') });
    expect(execute).not.toHaveBeenCalled();
  });

  it('只读档能运行只读命令，写对话文件的在执行前拒绝', async () => {
    const harness = await createHarness({
      slides: {
        prepare: input => ready(succeed, {
          internalDataAccess: 'required', conversationFiles: input.argv[0] === 'export' ? 'write' : 'none',
        }).prepare(input),
      },
      permission: permissionContext({ level: 'read_only' }),
    });
    expect(await harness.fail(['slides', 'export']))
      .toMatchObject({ exitCode: 77, message: expect.stringContaining('requires write access, but this run is read-only') });
    expect(parseData(await harness.run(['slides', 'read'])).stdout).toBe('ran\n');
  });

  it('命令没做成时，失败文字是命令自己的说明，错误码带着它的退出码', async () => {
    const harness = await createHarness({
      slides: { prepare: ({ argv }) => ({ status: 'completed', result: argv[0] === 'silent'
        ? { exitCode: 77, stdout: '', stderr: '' }
        : { exitCode: 1, stdout: '{"partial":true}\n', stderr: 'deck_not_found: No such deck.\n' } }) },
    });
    expect(await harness.fail(['slides', 'read'])).toEqual({ exitCode: 1, message: 'deck_not_found: No such deck.\n{"partial":true}' });
    expect(await harness.fail(['slides', 'silent', '--now'])).toEqual({ exitCode: 77, message: 'linnya slides silent exited with code 77.' });
    expect(readLinnyaCommandExitCode('image_generation.model_not_configured')).toBeUndefined();
  });

  it('未知异常只给关联号，异常正文进宿主诊断', async () => {
    const harness = await createHarness({
      slides: ready(async () => { throw new Error('secret database path /private-data/workspace.sqlite'); }),
    });
    expect(await harness.fail(['slides', 'fonts', 'list'])).toEqual({
      exitCode: 70, message: 'runtime_failure: The command failed unexpectedly. Reference: correlation-1.',
    });
    expect(harness.diagnostics).toEqual([expect.objectContaining({
      correlationId: 'correlation-1', stage: 'execute', toolCallId: CALL_ID, command: 'slides',
      error: expect.objectContaining({ message: expect.stringContaining('secret database path') }),
    })]);
  });

  it('工具调用被停止时取消命令', async () => {
    const abortController = new AbortController();
    const harness = await createHarness({
      slides: ready(context => new Promise((_resolve, reject) => {
        context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true });
        abortController.abort(new Error('run stopped'));
      })),
      abortSignal: abortController.signal,
    });
    expect(await harness.fail(['slides', 'render'])).toMatchObject({ exitCode: 130, message: expect.stringMatching(/^cancelled: /u) });
  });

  it('用户停用插件时：进行中的命令被取消并等它收尾，停用后拒绝新调用，重新启用后恢复', async () => {
    const executed = vi.fn();
    let markStarted = () => {};
    const started = new Promise<void>(resolve => { markStarted = resolve; });
    let cleanedUp = false;
    const harness = await createHarness({
      slides: ready(context => {
        executed();
        if (executed.mock.calls.length > 1) return succeed();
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
      }),
    });

    const running = harness.fail(['slides', 'export']);
    await started;
    await deactivateStaleBackendPluginClis([]);
    expect(cleanedUp).toBe(true);
    expect(await running).toMatchObject({ exitCode: 130 });

    expect(await harness.fail(['slides', 'export'])).toMatchObject({ exitCode: 69, message: expect.stringMatching(/^plugin_unavailable: /u) });
    expect(executed).toHaveBeenCalledTimes(1);

    if (harness.registration) activateDesiredBackendPluginClis([harness.registration]);
    expect(parseData(await harness.run(['slides', 'export'])).exit_code).toBe(0);
    expect(executed).toHaveBeenCalledTimes(2);
  });

  it('stageConversationFile 复用外层已获取的会话目录 admission，不会在非可重入锁上死锁', async () => {
    const temporaryDirectory = await createConversationRoot();
    let admissionCount = 0;
    let active = false;
    const nonReentrant = (absolutePath: string): ConversationWorkDirectoryAdmissionPort => ({
      async withAdmission(_request, admitted) {
        if (active) throw new Error('Re-entrant admission deadlock detected');
        admissionCount += 1;
        active = true;
        try {
          return await admitted({
            identity: deriveConversationWorkDirectoryIdentity(CONVERSATION_ID), absolutePath, status: 'existing',
          });
        } finally {
          active = false;
        }
      },
    });
    const harness = await createHarness({
      slides: ready(async context => {
        const staged = await context.stageConversationFile?.('inputs/batch.json');
        if (!staged) throw new Error('Expected stageConversationFile');
        return { exitCode: 0, stdout: await fsp.readFile(staged.file.path, 'utf8'), stderr: '' };
      }, { conversationFiles: 'read' }),
      admission: nonReentrant,
      conversationInput: ({ conversationId, signal, admittedRoot }) => createConversationFileInputSession({
        conversationId, signal, admission: nonReentrant(admittedRoot ?? ''), temporaryDirectory,
        ...(admittedRoot === undefined ? {} : { admittedRoot }),
      }),
    });

    const output = await harness.run(['slides', 'apply', '--ops-file', 'inputs/batch.json'], [{ name: 'batch.json', text: '{"ok":true}\n' }]);
    expect(parseData(output)).toMatchObject({ exit_code: 0, stdout: '{"ok":true}\n' });
    expect(admissionCount).toBe(1);
  });

  it('不进入任何 Linnya Agent 的工具清单：它们在 Shell 里运行同一行命令', () => {
    for (const definition of getBuiltinAgentDefinitions()) {
      expect(definition.config?.availableTools ?? []).not.toContain(LINNYA_COMMAND_TOOL_NAME);
    }
  });
});
