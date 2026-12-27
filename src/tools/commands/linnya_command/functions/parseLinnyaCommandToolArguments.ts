import { z } from 'zod';

import { LinnyaCommandArgvSchema } from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';

/** 一次最多交几份输入文件；画布一批操作只要一份，留一点余量给“操作加说明”之类的组合。 */
export const LINNYA_COMMAND_MAX_INPUT_FILES = 8;
/** 单份输入的字符上限。外部控制桥的请求体本身限 1 MiB，这里与它同量级，防止工具参数无界。 */
export const LINNYA_COMMAND_MAX_INPUT_FILE_CHARS = 1024 * 1024;

const LinnyaCommandToolArgumentsSchema = z.object({
  argv: LinnyaCommandArgvSchema.min(1),
  input_files: z.array(z.object({
    // 只是文件名：不含目录分隔符、不能是 . 或 ..，命令按 inputs/<名称> 读取。
    name: z.string().max(128).regex(/^[\p{L}\p{N}_-][\p{L}\p{N}._-]*$/u, 'must be a plain file name'),
    text: z.string().max(LINNYA_COMMAND_MAX_INPUT_FILE_CHARS),
  }).strict())
    .max(LINNYA_COMMAND_MAX_INPUT_FILES)
    .refine(files => new Set(files.map(file => file.name)).size === files.length, 'file names must be unique')
    .optional(),
}).strict();

export type LinnyaCommandToolArguments = z.infer<typeof LinnyaCommandToolArgumentsSchema>;

export function parseLinnyaCommandToolArguments(
  args: unknown,
): { readonly success: true; readonly value: LinnyaCommandToolArguments } | { readonly success: false; readonly error: string } {
  const parsed = LinnyaCommandToolArgumentsSchema.safeParse(args);
  if (parsed.success) return { success: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  const field = issue?.path.join('.') || 'arguments';
  return { success: false, error: `${field}: ${issue?.message ?? 'invalid arguments'}` };
}
