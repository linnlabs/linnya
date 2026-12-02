import { randomUUID } from 'node:crypto';

import type { ConversationWorkDirectoryAdmissionPort } from '../../conversation-lifecycle';
import {
  PluginCliBridgeFailure,
  PluginCliInvocationUnexpectedError,
  invokePluginCliContribution,
  type PluginCliInvocationDependencies,
} from '../../plugin-cli-shell-bridge';
import type {
  PluginCliToolDiagnosticPort,
  PluginCliToolExternalSenderReader,
  PluginCliToolInvocationRequest,
  PluginCliToolInvocationResult,
  PluginCliToolRuntimePort,
} from '../definitions/pluginCliToolRuntime';
import { writePluginCliInputFiles } from './writePluginCliInputFiles';

/** 输入文件没写成（磁盘、inputs/ 被换成链接等）：真实异常带阶段进宿主日志，命令结果只给关联号。 */
class PluginCliInputWriteError extends Error {
  readonly name = 'PluginCliInputWriteError';
  constructor(readonly causeError: unknown) {
    super('Plugin CLI input files could not be written.');
  }
}

/** 输入文件写在会话目录里，和插件写产物一样要求运行不是只读档位；拒绝发生在写盘之前。 */
async function writeRequestInputFiles(request: PluginCliToolInvocationRequest, root: string): Promise<void> {
  if (request.permission.permission_level === 'read_only') {
    throw new PluginCliBridgeFailure(
      'permission_denied',
      77,
      'Writing input files requires write access, but this run is read-only.',
    );
  }
  try {
    await writePluginCliInputFiles({
      root,
      files: request.inputFiles,
      ...(request.signal ? { signal: request.signal } : {}),
    });
  } catch (error: unknown) {
    if (request.signal?.aborted) {
      throw new PluginCliBridgeFailure('cancelled', 130, 'Plugin CLI invocation was cancelled.');
    }
    throw new PluginCliInputWriteError(error);
  }
}

/**
 * 外部命令行的 plugin_cli 入口。它和 Linnya Agent 在 Shell 里运行 `linnya-<plugin>`
 * 走同一份执行规则，只是身份与权限来自本次工具调用，而不是父 Shell execution。
 *
 * 插件在会话工作目录准入内执行：截图、导出文件写入期间，会话删除流程会等待它结束。
 */
export function createPluginCliToolRuntime(input: {
  readonly dependencies: Omit<PluginCliInvocationDependencies, 'createInvocationId' | 'coreCli'>;
  readonly conversationAdmission: ConversationWorkDirectoryAdmissionPort;
  /** 外部入口登记运行时冻结的发件人；交给插件标出执行者，权限判断不读它。 */
  readonly readExternalSender: PluginCliToolExternalSenderReader;
  readonly diagnostics: PluginCliToolDiagnosticPort;
  readonly createInvocationId?: () => string;
  readonly createCorrelationId?: () => string;
}): PluginCliToolRuntimePort {
  const createCorrelationId = input.createCorrelationId ?? randomUUID;
  const dependencies: PluginCliInvocationDependencies = Object.freeze({
    ...input.dependencies,
    createInvocationId: input.createInvocationId ?? randomUUID,
  });

  async function invoke(request: PluginCliToolInvocationRequest): Promise<PluginCliToolInvocationResult> {
    try {
      return await input.conversationAdmission.withAdmission(
        { conversationId: request.conversationId },
        async directory => {
          if (request.inputFiles.length) await writeRequestInputFiles(request, directory.absolutePath);
          const externalSender = input.readExternalSender(request.agentRunId);
          const createConversationInput = dependencies.createConversationInput;
          const admittedDependencies: PluginCliInvocationDependencies = createConversationInput
            ? Object.freeze({
                ...dependencies,
                createConversationInput: options =>
                  createConversationInput({ ...options, admittedRoot: directory.absolutePath }),
              })
            : dependencies;
          const result = await invokePluginCliContribution({
            target: { kind: 'plugin', pluginId: request.pluginId },
            argv: request.argv,
            scope: {
              conversationId: request.conversationId,
              agentRunId: request.agentRunId,
              conversationRoot: directory.absolutePath,
              invocationIdPrefix: request.toolCallId,
              permission: {
                internalDataAccess: request.permission.internal_data_access,
                effectiveLevel: request.permission.permission_level,
              },
              deliverCommittedResult: request.deliverCommittedResult,
              permissionSubject: 'this run',
              // 外部命令行的运行承诺不调用 Linnya 的模型；需要模型的插件命令只能由 Linnya Agent 在 Shell 里运行。
              hostInference: {
                status: 'unavailable',
                reason: 'This plugin CLI command uses Linnya models; plugin_cli runs without Linnya models.',
              },
              signals: request.signal ? [request.signal] : [],
              ...(externalSender ? { externalSender } : {}),
              ...(request.actionActor ? { actionActor: request.actionActor } : {}),
            },
            dependencies: admittedDependencies,
          });
          return {
            status: 'completed' as const,
            exitCode: result.exitCode,
            stdout: result.stdout,
            stderr: result.stderr,
          };
        },
      );
    } catch (error: unknown) {
      if (error instanceof PluginCliBridgeFailure) {
        return { status: 'rejected', code: error.code, exitCode: error.exitCode, message: error.message };
      }
      const correlationId = createCorrelationId();
      const unexpected = error instanceof PluginCliInvocationUnexpectedError ? error : undefined;
      const inputWrite = error instanceof PluginCliInputWriteError ? error : undefined;
      input.diagnostics.recordUnexpectedFailure({
        correlationId,
        stage: unexpected?.stage ?? (inputWrite ? 'write_input_files' : 'work_directory_admission'),
        conversationId: request.conversationId,
        agentRunId: request.agentRunId,
        toolCallId: request.toolCallId,
        pluginId: request.pluginId,
        ...(unexpected?.invocationId ? { invocationId: unexpected.invocationId } : {}),
        error: unexpected?.causeError ?? inputWrite?.causeError ?? error,
      });
      return {
        status: 'rejected',
        code: 'runtime_failure',
        exitCode: 70,
        message: `Plugin CLI failed unexpectedly. Reference: ${correlationId}.`,
      };
    }
  }

  return Object.freeze({ invoke });
}
