import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema } from './scalar-schemas';

/** 当前执行事实，不是未读通知；读取不会清除中断，也不授权恢复或审批。 */
export const ConversationActivitySchema = z.object({
  state: z.enum(['running', 'awaiting_answer', 'awaiting_approval', 'interrupted', 'idle', 'unavailable']),
  source: z.enum(['run_registry', 'none']),
  run_id: NonEmptyStringSchema.nullable(),
  run_status: z.enum(['pending', 'running', 'awaiting_user', 'paused', 'completed', 'failed', 'cancelled']).nullable(),
  reason: z.enum(['cancelled', 'failed', 'paused', 'approval_unavailable']).nullable(),
  updated_at: NonNegativeIntegerSchema.nullable(),
  pause: z.object({ settled: z.boolean(), reason: z.string().optional() }).strict().nullable(),
  /** null 表示审批 owner 不可读取，不能当作零个待审批。 */
  pending_approval_count: NonNegativeIntegerSchema.nullable(),
}).strict();

export type ConversationActivity = z.infer<typeof ConversationActivitySchema>;

/** 全工作区的非空闲对话；不在列表里的对话就是空闲。 */
export const ConversationActivityListSchema = z.object({
  conversations: z.array(z.object({
    conversation_id: NonEmptyStringSchema,
    project_id: NonEmptyStringSchema.nullable(),
    activity: ConversationActivitySchema,
  }).strict()),
}).strict();

export type ConversationActivityList = z.infer<typeof ConversationActivityListSchema>;
