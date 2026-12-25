import { createAlibaba } from '@ai-sdk/alibaba';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText, transcribe } from 'ai';
import { TRANSCRIPTION_CAPABILITY_IDS, type TranscriptionRoute } from '@app/schemas/transcription';
import type { TranscriptionOutput } from 'src/features/transcription';

export interface ResolvedAiSdkTranscriptionRoute {
  readonly route: TranscriptionRoute;
  readonly apiKey: string;
}

export interface AiSdkTranscriptionRequest {
  readonly audio: Uint8Array;
  readonly signal?: AbortSignal;
}

/**
 * 请求格式、音频类型识别、返回格式和响应解析都由官方 package 维护，这里只选 package、投影结果。
 *
 * 不传返回格式：哪些模型能给句子级时间由上游的模型表决定，不认识的模型按服务默认返回文字。
 * 不传语言和提示词：`gpt-transcribe` 不接受单一语言参数，固定语言也会把其他语种的录音识别错，
 * 语言由模型自己判断。
 */
export async function transcribeWithAiSdk(
  { route, apiKey }: ResolvedAiSdkTranscriptionRoute,
  request: AiSdkTranscriptionRequest
): Promise<TranscriptionOutput> {
  const connection = { baseURL: route.base_url, apiKey };
  const attempt = { maxRetries: 0, abortSignal: request.signal };
  switch (route.capability_id) {
    case TRANSCRIPTION_CAPABILITY_IDS.OPENAI: {
      const result = await transcribe({
        model: createOpenAI(connection).transcription(route.endpoint_model_id),
        audio: request.audio,
        ...attempt,
      });
      return {
        text: result.text,
        language: result.language,
        duration: result.durationInSeconds,
        segments: result.segments.map(({ text, startSecond, endSecond }) => ({
          text,
          start: startSecond,
          end: endSecond,
        })),
      };
    }
    case TRANSCRIPTION_CAPABILITY_IDS.ALIBABA: {
      // 录音作为一条用户消息发送，回复正文就是识别出的文字；这个接口不返回时间。
      const result = await generateText({
        model: createAlibaba(connection)(route.endpoint_model_id),
        messages: [
          { role: 'user', content: [{ type: 'file', data: request.audio, mediaType: 'audio' }] },
        ],
        ...attempt,
      });
      return { text: result.text };
    }
  }
}
