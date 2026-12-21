import { randomUUID } from 'node:crypto';

import type { ConversationWorkDirectoryAdmissionPort } from '../../conversation-lifecycle';
import {
  PluginCliBridgeFailure,
  PluginCliInvocationUnexpectedError,
  invokePluginCliContribution,
  type PluginCliInvocationDependencies,
} from '../../plugin-cli-shell-bridge';
import {
  CORE_CLI_EXTERNAL_ALLOWED_SUBCOMMANDS,
  type CoreCliToolDiagnosticPort,
  type CoreCliToolExternalSenderReader,
  type CoreCliToolInvocationRequest,
  type CoreCliToolInvocationResult,
  type CoreCliToolRuntimePort,
} from '../definitions/coreCliToolRuntime';

function formatExternalCoreCliHelp(allowed: readonly string[]): string {
  return [
    'Linnya external core_cli (model-less subset)',
    `Allowed subcommands: ${allowed.join(', ')}`,
    'Usage: linnya tools call core_cli --project ID --args-json \'{"argv":["<subcommand>",...]}\'',
    'Run ["<subcommand>","--help"] for options.',
    ...(allowed.includes('needs') ? ['Use needs list or needs confirm. The user must confirm in the Linnya window.'] : []),
    ...(allowed.includes('decisions') ? ['Use decisions create to ask the user to choose between options, then decisions show to read the answer.'] : []),
    ...(allowed.includes('restore') ? ['Restore requires --to <order>, --yes and internal write access.'] : []),
  ].join('\n');
}

/**
 * 外部命令行的 core_cli 入口。它与 Linnya Agent 在 Shell 里运行 `linnya <command>`
 * 共用同一个 Core CLI 与 invokePluginCliContribution({ target: { kind: 'core' } })，
 * 但只放行已审查的无模型白名单子命令。
 */
export function createCoreCliToolRuntime(input: {
  readonly dependencies: Omit<PluginCliInvocationDependencies, 'createInvocationId'> & {
    readonly coreCli: NonNullable<PluginCliInvocationDependencies['coreCli']>;
  };
  readonly conversationAdmission: ConversationWorkDirectoryAdmissionPort;
  readonly readExternalSender: CoreCliToolExternalSenderReader;
  readonly diagnostics: CoreCliToolDiagnosticPort;
  readonly allowedSubcommands?: readonly string[];
  readonly createInvocationId?: () => string;
  readonly createCorrelationId?: () => string;
}): CoreCliToolRuntimePort {
  const createCorrelationId = input.createCorrelationId ?? randomUUID;
  const allowedSubcommands = input.allowedSubcommands ?? CORE_CLI_EXTERNAL_ALLOWED_SUBCOMMANDS;
  const allowedSet = new Set(allowedSubcommands);
  const dependencies: PluginCliInvocationDependencies = Object.freeze({
    ...input.dependencies,
    createInvocationId: input.createInvocationId ?? randomUUID,
  });

  async function invoke(request: CoreCliToolInvocationRequest): Promise<CoreCliToolInvocationResult> {
    const [subcommand, ...rest] = request.argv;
    if (request.argv.length === 1 && (subcommand === '--help' || subcommand === '-h')) {
      return {
        status: 'completed',
        exitCode: 0,
        stdout: `${formatExternalCoreCliHelp(allowedSubcommands)}\n`,
        stderr: '',
      };
    }
    if (!subcommand || !allowedSet.has(subcommand)) {
      return {
        status: 'rejected',
        code: 'permission_denied',
        exitCode: 77,
        message: `core_cli allows only [${allowedSubcommands.join(', ')}]; subcommand "${subcommand ?? ''}" is unavailable outside Linnya shell.`,
      };
    }

    try {
      const execute = async (root: string) => {
        const externalSender = input.readExternalSender(request.agentRunId);
        const createConversationInput = dependencies.createConversationInput;
        const admittedDependencies: PluginCliInvocationDependencies = createConversationInput
          ? Object.freeze({
              ...dependencies,
              createConversationInput: options =>
                createConversationInput({ ...options, admittedRoot: root }),
            })
          : dependencies;
        const result = await invokePluginCliContribution({
          target: { kind: 'core', externalTool: true },
          argv: [subcommand, ...rest],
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
            hostInference: {
              status: 'unavailable',
              reason: 'core_cli runs without Linnya models.',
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
      };
      const conversationId = request.conversationId;
      // 这两条命令会核对卡片引用的文件，核对时按卡所在的对话另行准入。先释放调用对话的排他准入，否则会等自己释放目录。
      if (subcommand === 'needs' || subcommand === 'decisions') {
        const root = await input.conversationAdmission.withAdmission({ conversationId }, directory => directory.absolutePath);
        return await execute(root);
      }
      return await input.conversationAdmission.withAdmission({ conversationId }, directory => execute(directory.absolutePath));
    } catch (error: unknown) {
      if (error instanceof PluginCliBridgeFailure) {
        return { status: 'rejected', code: error.code, exitCode: error.exitCode, message: error.message };
      }
      const correlationId = createCorrelationId();
      const unexpected = error instanceof PluginCliInvocationUnexpectedError ? error : undefined;
      input.diagnostics.recordUnexpectedFailure({
        correlationId,
        stage: unexpected?.stage ?? 'work_directory_admission',
        conversationId: request.conversationId,
        agentRunId: request.agentRunId,
        toolCallId: request.toolCallId,
        ...(unexpected?.invocationId ? { invocationId: unexpected.invocationId } : {}),
        error: unexpected?.causeError ?? error,
      });
      return {
        status: 'rejected',
        code: 'runtime_failure',
        exitCode: 70,
        message: `Core CLI failed unexpectedly. Reference: ${correlationId}.`,
      };
    }
  }

  return Object.freeze({ invoke });
}
