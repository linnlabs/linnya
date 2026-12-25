import * as z from 'zod';
import { NonNegativeIntegerSchema } from '../scalar-schemas';

/**
 * 外部 core_cli 工具的结果数据。Host 工具写出它，linnya 命令行读取 stdout，
 * 并结合回执里的 conversation_directory 把 conversation:/ 产物换成本机路径。
 *
 * 会话目录不放在这里，只随回执交给命令行。命令自己的输出可以带本机路径，
 * 例如 `linnya schedules folder` 给出项目放脚本的文件夹。
 */
export const CoreCliToolResultDataSchema = z.object({
  argv: z.array(z.string()),
  exit_code: NonNegativeIntegerSchema.max(255),
  stdout: z.string(),
  stderr: z.string(),
}).strict();
export type CoreCliToolResultData = z.infer<typeof CoreCliToolResultDataSchema>;

/**
 * 命令没有成功时，工具失败消息的 `error_code` 带着命令自己的退出码。
 * 外部命令行据此决定错误码和退出码，不解析失败文字。
 */
export function formatCoreCliErrorCode(exitCode: number): string {
  return `core_cli.exit_${exitCode}`;
}

export function readCoreCliExitCode(errorCode: string | undefined): number | undefined {
  const match = /^core_cli\.exit_(\d{1,3})$/u.exec(errorCode ?? '');
  return match ? Number(match[1]) : undefined;
}

/** 工具结构化结果：data 之外的 observation 是给调用方看的结果文本。 */
export const CoreCliToolStructuredResultSchema = z.object({
  data: CoreCliToolResultDataSchema,
  observation: z.string(),
}).strict();
export type CoreCliToolStructuredResult = z.infer<typeof CoreCliToolStructuredResultSchema>;

/** 界面工具卡在运行中/失败时只读显示 argv 用。 */
export const CoreCliToolDisplayArgsSchema = z.object({
  argv: z.array(z.string()),
});
export type CoreCliToolDisplayArgs = z.infer<typeof CoreCliToolDisplayArgsSchema>;
