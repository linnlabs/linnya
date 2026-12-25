import * as z from 'zod';
import { NonNegativeIntegerSchema } from '../scalar-schemas';
import { formatLinnyaCommandName } from './linnya-command-name';

/**
 * 从 Linnya 外的终端运行一条 `linnya` 命令时，在对话里留下的那次工具调用。
 *
 * 调用方不直接调用这个工具：终端发送命令请求，Host 核对后以这个工具名登记运行。
 * Linnya 自己的 Agent 在 Shell 里运行同样的命令，不会用到它。
 */
export const LINNYA_COMMAND_TOOL_NAME = 'linnya_command' as const;

/**
 * 命令做成时的完整结果，终端原样给出 stdout，不解析文字。没做成的命令是失败的工具调用，
 * 退出码在 `error_code` 里（`readLinnyaCommandExitCode`），界面因此显示为失败。
 *
 * 会话目录的本机路径不放在这里，只随回执交给终端：工具结果会写进事件并显示在界面。
 */
export const LinnyaCommandToolResultDataSchema = z.object({
  /** `linnya` 后面的词，例如 `["base", "read", "rows", "workspace:/选题.base"]`。 */
  argv: z.array(z.string()),
  exit_code: NonNegativeIntegerSchema.max(255),
  /** 产物以完整的 conversation:/ 字符串出现。 */
  stdout: z.string(),
  stderr: z.string(),
}).strict();
export type LinnyaCommandToolResultData = z.infer<typeof LinnyaCommandToolResultDataSchema>;

/** 工具结构化结果：data 之外的 observation 是给人看的文字。 */
export const LinnyaCommandToolStructuredResultSchema = z.object({
  data: LinnyaCommandToolResultDataSchema,
  observation: z.string(),
}).strict();
export type LinnyaCommandToolStructuredResult = z.infer<typeof LinnyaCommandToolStructuredResultSchema>;

/** 界面在运行中、失败时只能读到调用参数，用它显示命令行。参数个数与长度的限制归 Host 工具。 */
export const LinnyaCommandToolDisplayArgsSchema = z.object({
  argv: z.array(z.string()),
});
export type LinnyaCommandToolDisplayArgs = z.infer<typeof LinnyaCommandToolDisplayArgsSchema>;

/** 命令没做成时，工具失败消息的 `error_code` 带着命令自己的退出码。终端据此决定错误码，不解析失败文字。 */
export function formatLinnyaCommandErrorCode(exitCode: number): string {
  return `${LINNYA_COMMAND_TOOL_NAME}.exit_${exitCode}`;
}

/** 命令没做成的原因：先 stderr 后 stdout，都没有时说明退出码。工具失败消息和终端的错误用同一句。 */
export function describeLinnyaCommandFailure(
  { argv, exit_code: exitCode, stdout, stderr }: LinnyaCommandToolResultData,
): string {
  return [stderr, stdout].map(text => text.trimEnd()).filter(Boolean).join('\n')
    || `${formatLinnyaCommandName(argv)} exited with code ${exitCode}.`;
}

export function readLinnyaCommandExitCode(errorCode: string | undefined): number | undefined {
  const match = /^linnya_command\.exit_(\d{1,3})$/u.exec(errorCode ?? '');
  return match ? Number(match[1]) : undefined;
}
