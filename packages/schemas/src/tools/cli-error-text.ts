import { z } from 'zod';

const CliErrorSchema = z.looseObject({ code: z.string(), message: z.string() });

/** `linnya history`、`linnya slides` 等把错误放在 `error` 里，`linnya base` 直接写在最外层。 */
const CliErrorLineSchema = z.union([
  z.object({ error: CliErrorSchema }).transform(line => line.error),
  CliErrorSchema.extend({ ok: z.literal(false) }).transform(({ ok: _ok, ...error }) => error),
]);

/**
 * `linnya` 命令失败时，错误文字里有一行紧凑 JSON。给人看时把这一行换成“错误码: 说明”，其他行原样保留；
 * 错误另外带着细节（哪一步、哪个字段）时，接在下一行。对话里的 Agent 和终端收到的仍是完整原文。
 */
export function readableCliErrorText(text: string): string {
  return text.split('\n').map(line => {
    if (!line.trimStart().startsWith('{')) return line;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return line;
    }
    const error = CliErrorLineSchema.safeParse(value);
    if (!error.success) return line;
    const { code, message, ...details } = error.data;
    return `${code}: ${message}${Object.keys(details).length ? `\n${JSON.stringify(details)}` : ''}`;
  }).join('\n');
}
