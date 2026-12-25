import { randomUUID } from 'node:crypto';
import { isSharedLinnyaCommand, SHARED_LINNYA_COMMAND_NAMES } from '@app/schemas/linnya-commands';

import type { ConversationWorkDirectoryAdmissionPort } from '../../conversation-lifecycle';
import {
  PluginCliBridgeFailure,
  PluginCliInvocationUnexpectedError,
  invokePluginCliContribution,
  type PluginCliInvocationDependencies,
} from '../../plugin-cli-shell-bridge';
import type {
  CoreCliToolDiagnosticPort,
  CoreCliToolExternalSenderReader,
  CoreCliToolInvocationRequest,
  CoreCliToolInvocationResult,
  CoreCliToolRuntimePort,
} from '../definitions/coreCliToolRuntime';

const ALLOWED_COMMANDS = SHARED_LINNYA_COMMAND_NAMES.join(', ');
const HELP = `Commands for callers outside Linnya: ${ALLOWED_COMMANDS}
In a terminal, run them directly: linnya <command> --help
Through this tool, pass the same words as argv: linnya tools call core_cli --project ID --args-json '{"argv":["<command>","--help"]}'
`;

/**
 * 外部命令行的 core_cli 入口。它与 Linnya Agent 在 Shell 里运行 `linnya <command>`
 * 共用同一个 Core CLI 与 invokePluginCliContribution({ target: { kind: 'core' } })，
 * 但只放行 `SHARED_LINNYA_COMMAND_NAMES` 里的命令。
 */
export function createCoreCliToolRuntime(input: {
  readonly dependencies: Omit<PluginCliInvocationDependencies, 'createInvocationId'> & {
    readonly coreCli: NonNullable<PluginCliInvocationDependencies['coreCli']>;
  };
  readonly conversationAdmission: ConversationWorkDirectoryAdmissionPort;
  readonly readExternalSender: CoreCliToolExternalSenderReader;
  readonly diagnostics: CoreCliToolDiagnosticPort;
  readonly createInvocationId?: () => string;
  readonly createCorrelationId?: () => string;
}): CoreCliToolRuntimePort {
  const createCorrelationId = input.createCorrelationId ?? randomUUID;
  const dependencies: PluginCliInvocationDependencies = Object.freeze({
    ...input.dependencies,
    createInvocationId: input.createInvocationId ?? randomUUID,
  });

  async function invoke(request: CoreCliToolInvocationRequest): Promise<CoreCliToolInvocationResult> {
    const [subcommand, ...rest] = request.argv;
    if (request.argv.length === 1 && (subcommand === '--help' || subcommand === '-h')) {
      return { status: 'completed', exitCode: 0, stdout: HELP, stderr: '' };
    }
    if (!isSharedLinnyaCommand(subcommand)) {
      return {
        status: 'rejected',
        code: 'permission_denied',
        exitCode: 77,
        message: `Callers outside Linnya can run only ${ALLOWED_COMMANDS}, not "${subcommand}".`,
      };
    }

    try {
      return await input.conversationAdmission.withAdmission(
        { conversationId: request.conversationId },
        async directory => {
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
            target: { kind: 'core' },
            argv: [subcommand, ...rest],
            scope: {
              conversationId: request.conversationId,
              agentRunId: request.agentRunId,
              conversationRoot: directory.absolutePath,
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
        },
      );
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
