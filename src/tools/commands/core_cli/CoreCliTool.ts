import type { CoreCliToolResultData } from '@app/schemas';
import {
  CommandAgentRunIdSchema,
  CommandConversationIdSchema,
  CommandOriginToolCallIdSchema,
} from '@app/schemas/commands';

import { currentActionActor, resolveToolWriteActor } from 'src/domains/action-ledger';
import {
  BaseTool,
  type StructuredToolResult,
  type ToolContext,
  type ToolParameterSchema,
} from '../../types';
import {
  PLUGIN_CLI_MAX_ARG_COUNT,
  PLUGIN_CLI_MAX_ARG_LENGTH,
} from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';
import { parseCoreCliToolArguments } from './functions/parseCoreCliToolArguments';

function formatObservation(data: CoreCliToolResultData): string {
  const lines = [data.stdout.trimEnd()];
  if (data.stderr.trim()) lines.push(`stderr:\n${data.stderr.trimEnd()}`);
  return lines.filter(line => line.length > 0).join('\n\n') || 'linnya core command exited with code 0.';
}

/**
 * 外部命令行调用安全无模型的 Linnya Core CLI 命令（history / diff / restore / needs / decisions / agents）。
 *
 * 与 PluginCliTool 相同，严格只开放给外部命令行无模型工具批次；
 * 绝不进入 Linnya Agent 自己的工具白名单（对话内 Agent 在 Shell 里直接运行 `linnya <cmd>`）。
 */
export class CoreCliTool extends BaseTool {
  readonly name = 'core_cli';

  readonly description = `Run an allowed model-less Linnya Core CLI command (history, diff, restore, needs, decisions or agents).
Use ["needs","list"] for pending items. Only on the user’s explicit request in this conversation, use ["needs","confirm"] and wait for confirmation in the Linnya window.
Use ["decisions","create",...] to ask the user to choose between options, and ["decisions","show",CARD_ID] to read the answer after they decide.

This shares the exact same execution engine and permissions as running \`linnya <subcommand>\`
inside Linnya's conversation shell. Pass argv starting with the subcommand, for example:
["history", "workspace:/notes.md"] or ["diff", "workspace:/deck.slides", "--out"].

Use ["restore", "workspace:/deck.slides", "--to", "1", "--yes"] only when the user requested a restore.
Check history first. This replaces the current content, clears failed drafts and creates a new version.
Use ["agents", "list"] to see the user's own agents. Create or change one only when the user asked for it.

Start with argv ["--help"] to list supported external core subcommands.`;

  readonly parameters: ToolParameterSchema = {
    type: 'object',
    properties: {
      argv: {
        type: 'array',
        maxItems: PLUGIN_CLI_MAX_ARG_COUNT,
        items: { type: 'string', maxLength: PLUGIN_CLI_MAX_ARG_LENGTH, description: 'One command argument.' },
        description: 'Core command arguments after `linnya`, starting with the subcommand (e.g. ["history", "workspace:/doc.md"]).',
      },
    },
    required: ['argv'],
    additionalProperties: false,
  };

  protected override validateArguments(args: Record<string, unknown>): {
    success: boolean;
    error?: string;
  } {
    const parsed = parseCoreCliToolArguments(args);
    return parsed.success ? { success: true } : { success: false, error: parsed.error };
  }

  async run(args: Record<string, unknown>, context: ToolContext): Promise<string> {
    const runtime = context.coreCliToolRuntime;
    if (!runtime) throw new Error('core_cli 工具宿主运行时未配置');
    const permission = context.commandRunPermission;
    if (permission?.status !== 'available') {
      throw new Error('Command permission is unavailable for this run; core CLI commands cannot start.');
    }
    const parsed = parseCoreCliToolArguments(args);
    if (!parsed.success) throw new Error(parsed.error);
    const request = parsed.value;
    const actionActor = resolveToolWriteActor({
      identity: context,
      entry: currentActionActor(),
      entryHostToolCallId: context.authorizedHostToolCall?.toolCallId,
    });
    const result = await runtime.invoke({
      conversationId: CommandConversationIdSchema.parse(context.conversationId),
      agentRunId: CommandAgentRunIdSchema.parse(context.runId),
      toolCallId: CommandOriginToolCallIdSchema.parse(context.parentToolCallId),
      argv: request.argv,
      permission: permission.snapshot,
      ...(actionActor ? { actionActor } : {}),
      ...(context.abortSignal ? { signal: context.abortSignal } : {}),
    });
    if (result.status === 'rejected') {
      throw new Error(`linnya ${request.argv[0] ?? ''}: ${result.code} (exit ${result.exitCode}): ${result.message}`);
    }
    if (result.exitCode !== 0) {
      const detail = [result.stderr.trimEnd(), result.stdout.trimEnd()].filter(text => text.length > 0).join('\n');
      throw new Error(`linnya ${request.argv[0] ?? ''} exited with code ${result.exitCode}${detail ? `:\n${detail}` : '.'}`);
    }
    const data: CoreCliToolResultData = {
      argv: request.argv,
      exit_code: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
    };
    const structured: StructuredToolResult<CoreCliToolResultData> = {
      data,
      observation: formatObservation(data),
    };
    return JSON.stringify(structured);
  }
}
