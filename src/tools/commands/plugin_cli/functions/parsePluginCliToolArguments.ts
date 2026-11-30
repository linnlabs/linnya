import { z } from 'zod';

import {
  PLUGIN_CLI_MAX_ARG_COUNT,
  PLUGIN_CLI_MAX_ARG_LENGTH,
} from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';

/** 一次最多交几份输入文件；画布一批操作只要一份，留一点余量给“操作加说明”之类的组合。 */
export const PLUGIN_CLI_MAX_INPUT_FILES = 8;
/** 单份输入的字符上限。外部控制桥的请求体本身限 1 MiB，这里与它同量级，防止工具参数无界。 */
export const PLUGIN_CLI_MAX_INPUT_FILE_CHARS = 1024 * 1024;

// 只是文件名：不含目录分隔符、不能是 . 或 ..，插件按 conversation:/inputs/<名称> 读取。
const PluginCliInputFileNameSchema = z.string()
  .max(128)
  .regex(/^[\p{L}\p{N}_-][\p{L}\p{N}._-]*$/u, 'input file name must be a plain file name (letters, digits, ".", "_" or "-")');

// 与 Shell 桥协议同一组上限：同一插件命令不能因为入口不同而接受不同的参数。
const PluginCliToolArgumentsSchema = z.object({
  plugin_id: z.string().min(1).max(128).regex(/^[a-z0-9][a-z0-9._-]*$/u),
  argv: z.array(
    z.string()
      .max(PLUGIN_CLI_MAX_ARG_LENGTH)
      .refine(value => !value.includes('\0'), 'plugin CLI arguments must not contain NUL'),
  ).max(PLUGIN_CLI_MAX_ARG_COUNT),
  // 只有这个外部入口有：Shell 里的 Linnya Agent 直接在会话目录写文件，不需要它。
  input_files: z.array(z.object({
    name: PluginCliInputFileNameSchema,
    text: z.string().max(PLUGIN_CLI_MAX_INPUT_FILE_CHARS),
  }).strict())
    .max(PLUGIN_CLI_MAX_INPUT_FILES)
    .refine(files => new Set(files.map(file => file.name)).size === files.length, 'input file names must be unique')
    .optional(),
}).strict();

export type PluginCliToolArguments = z.infer<typeof PluginCliToolArgumentsSchema>;

export function parsePluginCliToolArguments(
  args: unknown,
): { readonly success: true; readonly value: PluginCliToolArguments } | { readonly success: false; readonly error: string } {
  const parsed = PluginCliToolArgumentsSchema.safeParse(args);
  if (parsed.success) return { success: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  const field = issue?.path.join('.') || 'arguments';
  return { success: false, error: `plugin_cli ${field}: ${issue?.message ?? 'invalid arguments'}` };
}
