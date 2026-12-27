import { randomUUID } from 'node:crypto';
import type { BackendPluginCliResult } from '@linnya/plugin-host-contract/backend';

import type { ConversationWorkDirectoryAdmissionPort } from '../../conversation-lifecycle';
import {
  PluginCliBridgeFailure,
  PluginCliInvocationUnexpectedError,
  inspectPluginCliContribution,
  invokePluginCliContribution,
  resolveLinnyaCommandTarget,
  type PluginCliInvocationDependencies,
} from '../../plugin-cli-shell-bridge';
import type {
  LinnyaCommandCheck,
  LinnyaCommandDiagnosticPort,
  LinnyaCommandExternalSenderReader,
  LinnyaCommandInvocationRequest,
  LinnyaCommandRuntimePort,
} from '../definitions/linnyaCommandRuntime';
import { writeLinnyaCommandInputFiles } from './writeLinnyaCommandInputFiles';

const NEEDS_MODELS = 'This command uses the models configured in Linnya, so it runs only inside a Linnya conversation. '
  + 'Ask a Linnya agent to run it: linnya send "<what you need>" --project ID.';

/** 输入文件没写成（磁盘、inputs/ 被换成链接等）：真实异常带阶段进宿主日志，命令结果只给关联号。 */
class InputWriteError extends Error {
  readonly name = 'LinnyaCommandInputWriteError';
  constructor(readonly causeError: unknown) {
    super('Command input files could not be written.');
  }
}

function failure(exitCode: number, message: string): BackendPluginCliResult {
  return { exitCode, stdout: '', stderr: `${message}\n` };
}

/** 与对话 Shell 里打印的一致：`<code>: <说明>`。 */
function rejection(error: PluginCliBridgeFailure): BackendPluginCliResult {
  return failure(error.exitCode, `${error.code}: ${error.message}`);
}

/** 输入文件写在会话目录里，和命令写产物一样要求运行不是只读档位；拒绝发生在写盘之前。 */
async function writeRequestInputFiles(request: LinnyaCommandInvocationRequest, root: string): Promise<void> {
  if (request.permission.permission_level === 'read_only') {
    throw new PluginCliBridgeFailure(
      'permission_denied',
      77,
      'Reading a file from this computer first copies it into the conversation directory, which needs write access, but this run is read-only.',
    );
  }
  try {
    await writeLinnyaCommandInputFiles({
      root,
      files: request.inputFiles,
      ...(request.signal ? { signal: request.signal } : {}),
    });
  } catch (error: unknown) {
    if (request.signal?.aborted) throw new PluginCliBridgeFailure('cancelled', 130, 'The command was cancelled.');
    throw new InputWriteError(error);
  }
}

/**
 * Linnya 外的终端运行 `linnya` 命令的入口。和对话里的 Shell 用同一份命令归属规则与执行规则，
 * 只是身份与权限来自本次工具调用，而不是父 Shell execution；内建命令按 `terminal` 环境装配，能做什么由它们自己限制。
 *
 * 命令在会话工作目录准入内执行：截图、导出文件写入期间，会话删除流程会等待它结束。
 */
export function createLinnyaCommandRuntime(input: {
  readonly dependencies: Omit<PluginCliInvocationDependencies, 'createInvocationId'> & {
    readonly coreCli: NonNullable<PluginCliInvocationDependencies['coreCli']>;
  };
  readonly conversationAdmission: ConversationWorkDirectoryAdmissionPort;
  /** 外部入口登记运行时冻结的发件人；交给命令标出执行者，权限判断不读它。 */
  readonly readExternalSender: LinnyaCommandExternalSenderReader;
  readonly diagnostics: LinnyaCommandDiagnosticPort;
  readonly createInvocationId?: () => string;
  readonly createCorrelationId?: () => string;
}): LinnyaCommandRuntimePort {
  const createCorrelationId = input.createCorrelationId ?? randomUUID;
  const dependencies: PluginCliInvocationDependencies = Object.freeze({
    ...input.dependencies,
    createInvocationId: input.createInvocationId ?? randomUUID,
  });
  const resolveTarget = (argv: readonly string[]) =>
    resolveLinnyaCommandTarget(argv, name => dependencies.resolveCli(name) !== undefined);

  function unexpectedFailure(
    details: Omit<Parameters<LinnyaCommandDiagnosticPort['recordUnexpectedFailure']>[0], 'correlationId'>,
  ): BackendPluginCliResult {
    const correlationId = createCorrelationId();
    input.diagnostics.recordUnexpectedFailure({ correlationId, ...details });
    return failure(70, `runtime_failure: The command failed unexpectedly. Reference: ${correlationId}.`);
  }

  function check(argv: readonly string[]): LinnyaCommandCheck {
    try {
      const inspection = inspectPluginCliContribution({ ...resolveTarget(argv), dependencies });
      if (inspection.status === 'completed') return { status: 'finished', result: inspection.result };
      if (inspection.status === 'requires_file') return { status: 'runnable', inputFiles: inspection.inputFiles };
      return inspection.access.hostInference?.length
        ? { status: 'finished', result: failure(69, NEEDS_MODELS) }
        : { status: 'runnable', inputFiles: inspection.inputFiles };
    } catch (error: unknown) {
      const result = error instanceof PluginCliBridgeFailure
        ? rejection(error)
        : unexpectedFailure({ stage: 'check', command: argv[0] ?? '', error });
      return { status: 'finished', result };
    }
  }

  async function invoke(request: LinnyaCommandInvocationRequest): Promise<BackendPluginCliResult> {
    try {
      const execute = async (root: string) => {
        const externalSender = input.readExternalSender(request.agentRunId);
        const { createConversationInput } = dependencies;
        return invokePluginCliContribution({
          ...resolveTarget(request.argv),
          scope: {
            conversationId: request.conversationId,
            agentRunId: request.agentRunId,
            conversationRoot: root,
            invocationIdPrefix: request.toolCallId,
            permission: {
              internalDataAccess: request.permission.internal_data_access,
              effectiveLevel: request.permission.permission_level,
            },
            permissionSubject: 'this run',
            ...(request.deliverCommittedResult ? { deliverCommittedResult: request.deliverCommittedResult } : {}),
            // 外部命令行的运行承诺不调用 Linnya 的模型。check 已经拦下这类命令，这里是执行时的同一条规则。
            hostInference: { status: 'unavailable', reason: NEEDS_MODELS },
            signals: request.signal ? [request.signal] : [],
            ...(externalSender ? { externalSender } : {}),
            ...(request.actionActor ? { actionActor: request.actionActor } : {}),
          },
          dependencies: createConversationInput
            ? {
                ...dependencies,
                createConversationInput: options =>
                  createConversationInput({ ...options, admittedRoot: root }),
              }
            : dependencies,
        });
      };
      const { conversationId } = request;
      const stage = async (root: string) => {
        if (request.inputFiles.length) await writeRequestInputFiles(request, root);
        return root;
      };
      // 这两种命令会按卡片所属会话再次准入。先放开调用会话，避免等待自己。
      if (request.argv[0] === 'needs' || request.argv[0] === 'decisions') {
        const root = await input.conversationAdmission.withAdmission({ conversationId }, directory => stage(directory.absolutePath));
        return await execute(root);
      }
      return await input.conversationAdmission.withAdmission({ conversationId }, async directory => execute(await stage(directory.absolutePath)));
    } catch (error: unknown) {
      if (error instanceof PluginCliBridgeFailure) return rejection(error);
      const unexpected = error instanceof PluginCliInvocationUnexpectedError ? error : undefined;
      const inputWrite = error instanceof InputWriteError ? error : undefined;
      return unexpectedFailure({
        stage: unexpected?.stage ?? (inputWrite ? 'write_input_files' : 'work_directory_admission'),
        conversationId: request.conversationId,
        agentRunId: request.agentRunId,
        toolCallId: request.toolCallId,
        command: request.argv[0] ?? '',
        ...(unexpected?.invocationId ? { invocationId: unexpected.invocationId } : {}),
        error: unexpected?.causeError ?? inputWrite?.causeError ?? error,
      });
    }
  }

  return Object.freeze({ check, invoke });
}
