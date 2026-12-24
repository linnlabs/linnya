import { z } from 'zod';
import type { TranscriptionOutput } from '../definitions/transcriptionPort';

const QwenAudioAnnotationSchema = z.object({
  type: z.literal('audio_info'),
  language: z.string(),
});

const QwenAsrResponseSchema = z.object({
  output: z.object({
    choices: z.array(z.object({
      message: z.object({
        content: z.array(z.object({ text: z.string() })),
        annotations: z.array(QwenAudioAnnotationSchema).optional(),
      }),
    })).min(1),
  }),
});

/**
 * 只接受 Qwen3-ASR-Flash 在 DashScope 同步接口上的官方非流式响应合同。
 * 同一模型的 OpenAI 兼容接口返回顶层 choices 和纯文本 content，本 adapter 不调用那个接口，不能混用两种结构。
 * 协议变化必须在 schema 与测试中显式升级，不能靠字段猜测静默吞掉。
 */
export function parseQwenAsrResponse(response: unknown): TranscriptionOutput {
  const parsed = QwenAsrResponseSchema.parse(response);
  const message = parsed.output.choices[0].message;
  const language = message.annotations?.[0]?.language;

  return {
    text: message.content.map(part => part.text).join(''),
    ...(language ? { language } : {}),
  };
}
