import { z } from 'zod';

const CliErrorEnvelopeSchema = z.object({
  ok: z.literal(false),
  error: z.object({ code: z.string(), message: z.string() }),
});

/**
 * `linnya history`、`linnya-slides` 这类命令失败时，错误文字里有一行紧凑 JSON
 * `{"ok":false,"error":{"code","message"}}`。给人看或再放进另一段 JSON 时，把这一行换成“错误码: 说明”；
 * 其他行原样保留。对话里的 Agent 收到的仍是完整原文。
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
    const envelope = CliErrorEnvelopeSchema.safeParse(value);
    return envelope.success ? `${envelope.data.error.code}: ${envelope.data.error.message}` : line;
  }).join('\n');
}
