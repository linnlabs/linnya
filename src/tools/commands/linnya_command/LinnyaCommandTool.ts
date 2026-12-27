import type { BackendPluginCliResult } from '@linnya/plugin-host-contract/backend';
import {
  LINNYA_COMMAND_TOOL_NAME,
  describeLinnyaCommandFailure,
  formatLinnyaCommandErrorCode,
  formatLinnyaCommandName,
  type LinnyaCommandToolResultData,
} from '@app/schemas';
import {
  CommandAgentRunIdSchema,
  CommandConversationIdSchema,
  CommandOriginToolCallIdSchema,
} from '@app/schemas/commands';

import { currentActionActor, resolveToolWriteActor } from 'src/domains/action-ledger';
import {
  PLUGIN_CLI_MAX_ARG_COUNT,
  PLUGIN_CLI_MAX_ARG_LENGTH,
} from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';
import {
  BaseTool,
  type StructuredToolResult,
  type ToolContext,
  type ToolParameterSchema,
} from '../../types';
import {
  LINNYA_COMMAND_MAX_INPUT_FILES,
  LINNYA_COMMAND_MAX_INPUT_FILE_CHARS,
  parseLinnyaCommandToolArguments,
} from './functions/parseLinnyaCommandToolArguments';

/** 命令没做成。`code` 带着它的退出码，由工具注册表写进失败消息的 `error_code`。 */
class LinnyaCommandError extends Error {
  readonly name = 'LinnyaCommandError';
  readonly code: string;

  constructor(exitCode: number, message: string) {
    super(message);
    this.code = formatLinnyaCommandErrorCode(exitCode);
  }
}

function toResultData(argv: readonly string[], { exitCode, stdout, stderr }: BackendPluginCliResult): LinnyaCommandToolResultData {
  return { argv: [...argv], exit_code: exitCode, stdout, stderr };
}

function serializeResult(argv: readonly string[], result: BackendPluginCliResult): string {
  const structured: StructuredToolResult<LinnyaCommandToolResultData> = {
    data: toResultData(argv, result),
    observation: [result.stdout, result.stderr].map(text => text.trimEnd()).filter(Boolean).join('\n')
      || `${formatLinnyaCommandName(argv)} finished without output.`,
  };
  return JSON.stringify(structured);
}

/**
 * 从 Linnya 外的终端运行的一条 `linnya` 命令，不调用 Linnya 的模型。
 *
 * 只由对话控制在收到终端的命令请求后登记（`conversation-control` 的 `commands`）；它不在工具清单里，
 * 也不能进 Agent 的工具白名单：Linnya 自己的 Agent 在 Shell 里运行同一行命令。
 */
export class LinnyaCommandTool extends BaseTool {
  readonly name = LINNYA_COMMAND_TOOL_NAME;

  readonly description = 'One `linnya` command run from a terminal outside Linnya. Started by the linnya CLI, not called directly.';

  readonly parameters: ToolParameterSchema = {
    type: 'object',
    properties: {
      argv: {
        type: 'array',
        minItems: 1,
        maxItems: PLUGIN_CLI_MAX_ARG_COUNT,
        items: { type: 'string', maxLength: PLUGIN_CLI_MAX_ARG_LENGTH, description: 'One command argument.' },
        description: 'The words after `linnya`, for example ["history", "workspace:/notes.md"].',
      },
      input_files: {
        type: 'array',
        maxItems: LINNYA_COMMAND_MAX_INPUT_FILES,
        description: 'UTF-8 text files the command reads, written to inputs/<name> in the conversation directory first.',
        items: {
          type: 'object',
          description: 'One input file.',
          properties: {
            name: { type: 'string', maxLength: 128, description: 'Plain file name, no folders.' },
            text: { type: 'string', maxLength: LINNYA_COMMAND_MAX_INPUT_FILE_CHARS, description: 'File content.' },
          },
          required: ['name', 'text'],
          additionalProperties: false,
        },
      },
    },
    required: ['argv'],
    additionalProperties: false,
  };

  protected override validateArguments(args: Record<string, unknown>): {
    success: boolean;
    error?: string;
  } {
    const parsed = parseLinnyaCommandToolArguments(args);
    return parsed.success ? { success: true } : { success: false, error: parsed.error };
  }

  async run(args: Record<string, unknown>, context: ToolContext): Promise<string> {
    const runtime = context.linnyaCommandRuntime;
    if (!runtime) throw new Error('linnya_command 工具宿主运行时未配置');
    const permission = context.commandRunPermission;
    if (permission?.status !== 'available') {
      throw new Error('Command permission is unavailable for this run; the command cannot start.');
    }
    const parsed = parseLinnyaCommandToolArguments(args);
    if (!parsed.success) throw new Error(parsed.error);
    const { argv, input_files: inputFiles = [] } = parsed.value;
    // 命令改用户文档时记到谁名下：与文件工具同一条规则，外部命令行接纳的那次调用记为 external。
    const actionActor = resolveToolWriteActor({
      identity: context,
      entry: currentActionActor(),
      entryHostToolCallId: context.authorizedHostToolCall?.toolCallId,
    });
    // 只在原 Host 单次调用上提前交付。沿用执行凭据的原 call / execution 校验，禁止把空凭据当作可重试标记。
    const hostCall = context.authorizedHostToolCall;
    const receipts = context.toolResultReceipts;
    const deliverCommittedResult = receipts && hostCall?.resultReceiver === 'host_caller'
      && hostCall.toolName === this.name && hostCall.toolCallId === context.parentToolCallId
      ? (reply: BackendPluginCliResult) => receipts.returned(hostCall.toolCallId, this.name, serializeResult(argv, reply))
      : undefined;
    const result = await runtime.invoke({
      conversationId: CommandConversationIdSchema.parse(context.conversationId),
      agentRunId: CommandAgentRunIdSchema.parse(context.runId),
      toolCallId: CommandOriginToolCallIdSchema.parse(context.parentToolCallId),
      argv,
      inputFiles,
      permission: permission.snapshot,
      ...(deliverCommittedResult ? { deliverCommittedResult } : {}),
      ...(actionActor ? { actionActor } : {}),
      ...(context.abortSignal ? { signal: context.abortSignal } : {}),
    });
    if (result.exitCode !== 0) {
      throw new LinnyaCommandError(result.exitCode, describeLinnyaCommandFailure(toResultData(argv, result)));
    }
    return serializeResult(argv, result);
  }
}
