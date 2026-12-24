import * as z from 'zod';
import { NonNegativeIntegerSchema } from '../scalar-schemas';

/**
 * 外部 core_cli 工具的结果数据。Host 工具写出它，linnya 命令行读取 stdout，
 * 并结合回执里的 conversation_directory 把 conversation:/ 产物换成本机路径。
 *
 * 与 plugin_cli 相同：这里不放会话目录或任何本机绝对路径。
 */
export const CoreCliToolResultDataSchema = z.object({
  argv: z.array(z.string()),
  exit_code: NonNegativeIntegerSchema.max(255),
  stdout: z.string(),
  stderr: z.string(),
}).strict();
export type CoreCliToolResultData = z.infer<typeof CoreCliToolResultDataSchema>;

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
