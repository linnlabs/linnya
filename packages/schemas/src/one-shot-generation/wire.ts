import * as z from 'zod';
import { PromptKeys } from '../agent-config/index';
import { ONE_SHOT_INPUT_SCHEMAS } from './purposes';

/** Renderer 请求一次性调用的唯一地址；响应始终是 SSE，事件名与 payload 的 type 相同。 */
export const ONE_SHOT_GENERATION_PATH = '/api/v1/ai/one-shot';

const OneShotReasoningEffortSchema = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh']);

const requestFor = <P extends keyof typeof ONE_SHOT_INPUT_SCHEMAS>(purpose: P) => z.strictObject({
  purpose: z.literal(purpose),
  input: ONE_SHOT_INPUT_SCHEMAS[purpose],
  /** 已按用途解析好的模型；选择规则只在 Renderer 的统一入口执行一次，业务调用方不传。 */
  modelId: z.string().min(1),
  reasoningEffort: OneShotReasoningEffortSchema.optional(),
});

export const OneShotGenerationRequestSchema = z.discriminatedUnion('purpose', [
  requestFor(PromptKeys.AUTOCOMPLETE),
  requestFor(PromptKeys.WRITING),
  requestFor(PromptKeys.TRANSLATION),
  requestFor(PromptKeys.AUDIO_SUMMARY),
  requestFor(PromptKeys.CONVERSATION_TITLE),
]);

export type OneShotGenerationRequest = z.infer<typeof OneShotGenerationRequestSchema>;

export const ONE_SHOT_FAILURE_KINDS = ['invalid_request', 'model_unavailable', 'transport', 'provider', 'protocol', 'content_filter'] as const;
export type OneShotFailureKind = (typeof ONE_SHOT_FAILURE_KINDS)[number];

/**
 * 一条流恰好以一个 result 或 failure 结束；没有收尾事件就断开也算失败。
 * reset 表示上一次尝试已发出的文字作废，之后的 delta 从头开始。
 * result.text 是按用途整理过的完整文字，以它为准，不以 delta 的拼接为准。
 */
export const OneShotGenerationEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('delta'), text: z.string() }),
  z.strictObject({ type: z.literal('reset') }),
  z.strictObject({ type: z.literal('result'), text: z.string(), truncated: z.boolean() }),
  z.strictObject({
    type: z.literal('failure'),
    kind: z.enum(ONE_SHOT_FAILURE_KINDS),
    code: z.string().min(1),
    message: z.string(),
  }),
]);

export type OneShotGenerationEvent = z.infer<typeof OneShotGenerationEventSchema>;
