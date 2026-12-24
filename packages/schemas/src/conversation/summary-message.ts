import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema } from '../scalar-schemas';

/** Conversation 摘要展示需要的统计信息；比例统一使用 0..1。 */
export const ConversationSummaryInfoSchema = z.object({
  originalMessageCount: NonNegativeIntegerSchema,
  compressedMessageCount: NonNegativeIntegerSchema.optional(),
  compressionRatio: z.number().min(0).max(1).optional(),
  timeSaved: NonEmptyStringSchema.optional(),
}).strict();
export type ConversationSummaryInfo = z.infer<typeof ConversationSummaryInfoSchema>;

/** Renderer-only 摘要进度身份；由 summarization_start 的 event id 唯一派生。 */
export const ConversationSummarizationPresentationIdSchema = z.string()
  .startsWith('summarization_progress:')
  .brand<'ConversationSummarizationPresentationId'>();
export type ConversationSummarizationPresentationId = z.infer<
  typeof ConversationSummarizationPresentationIdSchema
>;

export function conversationSummarizationPresentationIdFromEventId(
  eventId: string,
): ConversationSummarizationPresentationId {
  return ConversationSummarizationPresentationIdSchema.parse(`summarization_progress:${eventId}`);
}

export const ConversationSummarizationProgressMetadataSchema = z.object({
  summarization_id: NonEmptyStringSchema,
  turn_id: NonEmptyStringSchema,
  run_id: NonEmptyStringSchema,
  execution_id: NonEmptyStringSchema,
  summary: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('summarizing'),
      info: ConversationSummaryInfoSchema,
    }).strict(),
    z.object({
      status: z.literal('completed'),
      info: ConversationSummaryInfoSchema,
      /** completed presentation 只能由这一条 durable summary fact 收口。 */
      historySummaryId: NonEmptyStringSchema,
    }).strict(),
    z.object({
      status: z.literal('error'),
      info: ConversationSummaryInfoSchema,
    }).strict(),
  ]),
}).strict();
export type ConversationSummarizationProgressMetadata = z.infer<
  typeof ConversationSummarizationProgressMetadataSchema
>;

/**
 * durable history_summary 的唯一 payload 合同。
 *
 * `status` 不在这里重复表达：history_summary 事实一旦存在就必然已经完成；
 * summarization_start/end/error 是实时 presentation，不允许写入 durable row。
 */
export const ConversationHistorySummaryPayloadSchema = z.object({
  summary: z.object({
    info: ConversationSummaryInfoSchema,
    replacedMessageIds: z.array(NonEmptyStringSchema),
    includedOldSummary: z.boolean().optional(),
  }).strict(),
}).strict();
export type ConversationHistorySummaryPayload = z.infer<typeof ConversationHistorySummaryPayloadSchema>;
