import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';

/** 对话列表中的定时任务折叠项。普通对话没有这一项。 */
export const ScheduledConversationFoldSchema = z.object({
  task_id: TrimmedStringSchema,
  task_name: NonEmptyStringSchema,
  unread_count: NonNegativeIntegerSchema,
  run_count: NonNegativeIntegerSchema,
}).strict();
export type ScheduledConversationFold = z.infer<typeof ScheduledConversationFoldSchema>;
