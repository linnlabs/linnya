import {
  CoreCliToolResultDataSchema,
  readableCliErrorText,
  readCoreCliExitCode,
  type ConversationControlErrorCode,
} from '@app/schemas';
import { LinnyaCliError, type ConversationControlClient, type LinnyaCliIo, type ToolCallInvocation } from '../definitions/cli';
import { executeToolCall } from './executeToolCall';

/** 命令自己的退出码换成外部命令行统一的错误码。 */
function errorCodeFor(exitCode: number | undefined): ConversationControlErrorCode {
  switch (exitCode) {
    case undefined:
    case 70: return 'internal_error';
    case 2: return 'invalid_request';
    case 69: return 'capability_unavailable';
    case 77: return 'approval_requires_user';
    case 130: return 'run_cancelled';
    default: return 'command_failed';
  }
}

function indentJson(text: string): string {
  try {
    return `${JSON.stringify(JSON.parse(text), null, 2)}\n`;
  } catch {
    return text;
  }
}

/**
 * 在终端直接运行 `linnya schedules`、`history` 这类两边共用的命令。
 * 执行在 Host；stdout 只有命令自己的输出，失败按命令行统一的错误 JSON 和退出码给出。
 */
export async function runSharedCommand({ client, invocation, io, now, sleep }: {
  readonly client: ConversationControlClient;
  readonly invocation: ToolCallInvocation;
  readonly io: LinnyaCliIo;
  readonly now?: () => number;
  readonly sleep?: (durationMs: number) => Promise<void>;
}): Promise<void> {
  const { tool, conversation_files: files = [] } = await executeToolCall({
    client, request: invocation.request, intervalMs: invocation.intervalMs, timeoutMs: invocation.timeoutMs, now, sleep,
  });
  const { status, data, error, error_code } = tool.payload;
  if (status !== 'success') {
    throw new LinnyaCliError(errorCodeFor(readCoreCliExitCode(error_code)), readableCliErrorText(error ?? 'The command failed.'));
  }
  const { stdout, stderr } = CoreCliToolResultDataSchema.parse(data);
  io.write(invocation.pretty ? indentJson(stdout) : stdout);
  // 输出里的 conversation:/ 文件写在会话目录里，外部调用方要本机路径才能打开。
  const notes = files.map(file => `${file.locator}: ${file.path}\n`).join('');
  if (stderr || notes) io.writeError(stderr + notes);
}
