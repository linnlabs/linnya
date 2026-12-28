import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';
import { z } from 'zod';
import { DecisionOptionSchema, DecisionStatusSchema } from '../conversation-decisions';
import { CONVERSATION_CONTROL_SCHEMA_VERSION } from './protocol';

/**
 * 外部 Agent 等一张决策卡的答复时用。`linnya decisions wait` 会隔几秒读一次，所以只给判断是否答复所需的字段，
 * 不带正文和材料状态；完整的卡用 `linnya decisions show` 看。
 */
export const ConversationControlDecisionsRequestSchema = z.object({
  schema_version: z.literal(CONVERSATION_CONTROL_SCHEMA_VERSION),
  command: z.literal('decisions'),
  action: z.literal('read_external'),
  id: TrimmedStringSchema.max(128),
}).strict();
export type ConversationControlDecisionsRequest = z.infer<typeof ConversationControlDecisionsRequestSchema>;

export const ConversationControlDecisionSchema = z.object({
  id: NonEmptyStringSchema,
  project_id: NonEmptyStringSchema.nullable(),
  title: NonEmptyStringSchema,
  status: DecisionStatusSchema,
  replaced_by: NonEmptyStringSchema.nullable(),
  answer: z.object({
    /** null 表示几个方案都没选，要求写在 `note` 里。 */
    option: DecisionOptionSchema.nullable(),
    note: NonEmptyStringSchema.nullable(),
    answered_at: NonNegativeIntegerSchema,
  }).strict().nullable(),
}).strict();
export type ConversationControlDecision = z.infer<typeof ConversationControlDecisionSchema>;

export const ConversationControlDecisionsResponseSchema = z.object({
  schema_version: z.literal(CONVERSATION_CONTROL_SCHEMA_VERSION),
  ok: z.literal(true),
  command: z.literal('decisions'),
  action: z.literal('read_external'),
  decision: ConversationControlDecisionSchema,
}).strict();
export type ConversationControlDecisionsResponse = z.infer<typeof ConversationControlDecisionsResponseSchema>;
