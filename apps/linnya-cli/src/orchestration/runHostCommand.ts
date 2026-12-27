import { isNeedsConfirmationCall } from '@app/schemas/linnya-commands';
import { stat } from 'node:fs/promises';
import { sleep as delay } from '@linnya/foundation';
import {
  LINNYA_COMMAND_TOOL_NAME,
  LinnyaCommandToolResultDataSchema,
  describeLinnyaCommandFailure,
  readLinnyaCommandExitCode,
  type ConversationControlCommandsRequest,
} from '@app/schemas';
import {
  LINNYA_CLI_EXIT,
  LinnyaCliError,
  type ConversationControlClient,
  type HostCommandInvocation,
  type LinnyaCliIo,
} from '../definitions/cli';
import { collectConversationFileLocators } from '../functions/collectConversationFileLocators';
import { TERMINAL_HELP_NOTE } from '../functions/formatCliHelp';
import { readCliTextFile, readLocalTextFile, type ReadCliTextFile } from '../functions/readLocalTextFile';
import { waitForToolMessage } from './waitForToolMessage';

/** 各命令没做成时的退出码不一样，终端统一成自己的那几个：写错、不可用、内部错误、要用户处理，其余是没做成。 */
function terminalExitCode(commandExitCode: number): number {
  switch (commandExitCode) {
    case 2: return LINNYA_CLI_EXIT.usage;
    case 69: return LINNYA_CLI_EXIT.unavailable;
    case 70: return LINNYA_CLI_EXIT.internal;
    case 77: return LINNYA_CLI_EXIT.needsUser;
    default: return LINNYA_CLI_EXIT.conflict;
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
 * 输出里的 conversation:/ 文件写在会话目录里，外部调用方要本机路径才能打开。
 * 只列出确实存在的文件；输出里提到但没有写出的定位符不冒充产物。
 */
async function describeConversationFiles(stdout: string, conversationDirectory: string): Promise<string> {
  const lines: string[] = [];
  for (const file of collectConversationFileLocators({ stdout, conversationDirectory })) {
    // 命令已经成功，这里只是补充说明：查不到的文件不列，不能反过来让它算失败。
    const info = await stat(file.path).catch(() => undefined);
    if (info?.isFile()) lines.push(`${file.locator}: ${file.path}\n`);
  }
  return lines.join('');
}

/** 领到的任务和对话里的文件都属于这段对话，隔久了要靠 ID 才接得上。只在新开时说一次。 */
function describeNewConversation(conversationId: string): string {
  return `Started conversation ${conversationId}. After a break, continue it with --conversation ${conversationId}.\n`;
}

/**
 * 运行一条在 Linnya 里执行的命令：`linnya history …`、`linnya base …`。写法与对话里的 Shell 相同。
 *
 * 终端不认识命令本身，参数原样交给 Host；命令要读本机文件时由 Host 说出是哪几份，这里读出内容再送去。
 * stdout 只有命令自己的输出，终端补充的说明（新开的对话、文件在本机的路径）写在 stderr。
 * 命令没做成时 stdout 为空，stderr 照原样给出它自己的说明，与对话里看到的相同；
 * 只有命令没跑起来（连不上、文件读不到、超时）才是终端自己的错误 JSON。返回终端的退出码。
 */
export async function runHostCommand(options: {
  readonly client: ConversationControlClient;
  readonly invocation: HostCommandInvocation;
  readonly io: LinnyaCliIo;
  readonly now?: () => number;
  readonly sleep?: (durationMs: number) => Promise<void>;
  readonly readTextFile?: ReadCliTextFile;
}): Promise<number> {
  const { client, invocation, io, now = Date.now, sleep = delay, readTextFile = readCliTextFile } = options;
  const { request, intervalMs, timeoutMs, pretty } = invocation;
  const startedAt = now();
  const submit = async (submitted: ConversationControlCommandsRequest) => {
    const response = await client.execute(submitted, isNeedsConfirmationCall(request.argv) ? { timeoutMs } : { remainingMs: timeoutMs - (now() - startedAt) });
    if (response.command === 'commands') return response;
    throw new LinnyaCliError('protocol_incompatible', 'The command returned another response type', false, 'commands');
  };

  const reportFailure = (commandExitCode: number, reason: string): number => {
    io.writeError(`${reason}\n`);
    return terminalExitCode(commandExitCode);
  };

  let answer = await submit(request);
  if (answer.status === 'input_files_required') {
    answer = await submit({
      ...request,
      input_files: answer.paths.map(path => ({
        path,
        text: readLocalTextFile(path, `The command reads ${path}, which must be a readable UTF-8 text file`, readTextFile),
      })),
    });
  }
  if (answer.status === 'input_files_required') {
    throw new LinnyaCliError('protocol_incompatible', 'Linnya asked for the same files again', false, 'commands');
  }

  if (answer.status === 'finished') {
    const { exit_code, stdout, stderr } = answer;
    if (exit_code !== 0) {
      return reportFailure(exit_code, describeLinnyaCommandFailure({ argv: request.argv, exit_code, stdout, stderr }));
    }
    // 没进对话就成功的只有帮助。
    io.write(`${stdout.trimEnd()}\n\n${TERMINAL_HELP_NOTE}\n`);
    return LINNYA_CLI_EXIT.success;
  }

  const { payload } = await waitForToolMessage({
    client, command: 'commands', toolName: LINNYA_COMMAND_TOOL_NAME, receipt: answer.receipt,
    wait: { startedAt, intervalMs, timeoutMs, now, sleep },
  });
  if (payload.status !== 'success') {
    const reason = payload.error ?? 'The command failed.';
    const commandExitCode = readLinnyaCommandExitCode(payload.error_code);
    if (commandExitCode === undefined) throw new LinnyaCliError('internal_error', reason, false, 'commands');
    return reportFailure(commandExitCode, reason);
  }
  const { stdout, stderr } = LinnyaCommandToolResultDataSchema.parse(payload.data);
  io.write(pretty ? indentJson(stdout) : stdout);
  const notes = [
    stderr,
    await describeConversationFiles(stdout, answer.conversation_directory),
    request.conversation_id || answer.conversation_reused ? '' : describeNewConversation(answer.receipt.conversation_id),
  ].join('');
  if (notes) io.writeError(notes);
  return LINNYA_CLI_EXIT.success;
}
