import { z } from 'zod';
import { TrimmedStringSchema } from '../scalar-schemas';

export const TRANSCRIPTION_CAPABILITY_IDS = {
  OPENAI: 'ai-sdk:openai-transcription',
  ALIBABA: 'ai-sdk:alibaba-transcription',
} as const;

const CanonicalBaseUrlSchema = TrimmedStringSchema.transform(value => value.replace(/\/+$/, ''));

const TranscriptionRouteBaseSchema = z.object({
  endpoint_id: TrimmedStringSchema,
  endpoint_model_id: TrimmedStringSchema,
  base_url: CanonicalBaseUrlSchema,
});

export const OpenAiAudioTranscriptionsRouteSchema = TranscriptionRouteBaseSchema.extend({
  api_surface: z.literal('openai_audio_transcriptions'),
  capability_id: z.literal(TRANSCRIPTION_CAPABILITY_IDS.OPENAI),
  auth_profile: z.literal('bearer'),
}).strict();

/** 阿里云百炼没有 `/audio/transcriptions`，Qwen 语音识别通过它的 OpenAI 兼容对话接口调用。 */
export const DashscopeAudioChatRouteSchema = TranscriptionRouteBaseSchema.extend({
  api_surface: z.literal('dashscope_audio_chat_completions'),
  capability_id: z.literal(TRANSCRIPTION_CAPABILITY_IDS.ALIBABA),
  auth_profile: z.literal('bearer'),
}).strict();

export const TranscriptionRouteSchema = z.discriminatedUnion('api_surface', [
  OpenAiAudioTranscriptionsRouteSchema,
  DashscopeAudioChatRouteSchema,
]);

export type TranscriptionRoute = z.infer<typeof TranscriptionRouteSchema>;

export function parseTranscriptionRoute(value: unknown): TranscriptionRoute {
  return TranscriptionRouteSchema.parse(value);
}
