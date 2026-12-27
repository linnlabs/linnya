import { NonEmptyStringSchema, NonNegativeIntegerSchema } from './scalar-schemas';
import { z } from 'zod';

/**
 * 一次处理多件“需要你”的事：Agent 只能请求，清单由 Host 按当时的事实生成，用户在界面上确认后才执行，结果记为用户本人。
 * 同一时刻最多有一份等确认的清单。它不落库：应用退出后没有一份过期的“同意”等着被执行。
 */

const id = NonEmptyStringSchema;

const project = { project_id: id, project_name: NonEmptyStringSchema };

/** 确认后会做什么。任务一律是“通过”，决策卡带上将要选的方案。 */
export const WorkbenchBatchItemSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('task'), id, ...project, title: z.string().nullable(),
    document_node_id: id, record_id: id, revision: NonNegativeIntegerSchema,
  }).strict(),
  z.object({
    kind: z.literal('decision'), id, ...project, title: NonEmptyStringSchema, conversation_id: id,
    option_id: id, option_label: NonEmptyStringSchema,
  }).strict(),
]);
export type WorkbenchBatchItem = z.infer<typeof WorkbenchBatchItemSchema>;

/** 留给用户单独处理的原因：要填内容、没有推荐方案、材料变过要重看、命令要逐条看清。 */
export const WorkbenchBatchSkipReasonSchema = z.enum(['needs_answer', 'no_recommendation', 'materials_changed', 'command']);
export type WorkbenchBatchSkipReason = z.infer<typeof WorkbenchBatchSkipReasonSchema>;

export const WorkbenchBatchSchema = z.object({
  id,
  created_at: NonNegativeIntegerSchema,
  /** 谁请求的。外部名称由调用方自报，没有自报时为 null。 */
  requester: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('conversation'), conversation_id: id }).strict(),
    z.object({ kind: z.literal('external'), name: NonEmptyStringSchema.nullable() }).strict(),
  ]),
  items: z.array(WorkbenchBatchItemSchema).min(1),
  skipped: z.array(z.object({
    id, ...project, title: z.string().nullable(), reason: WorkbenchBatchSkipReasonSchema,
  }).strict()),
}).strict();
export type WorkbenchBatch = z.infer<typeof WorkbenchBatchSchema>;

export const WorkbenchBatchPendingSchema = z.object({ batch: WorkbenchBatchSchema.nullable() }).strict();

/** 用户可以去掉其中几件再确认；`item_ids` 为 null 表示取消整份清单。 */
export const WorkbenchBatchReplySchema = z.object({ item_ids: z.array(id).min(1).nullable() }).strict();
export type WorkbenchBatchReply = z.infer<typeof WorkbenchBatchReplySchema>;

/** `changed`：确认期间已被处理或内容变了，没有执行。逐件独立，一件不成不影响其余。 */
export const WorkbenchBatchResultSchema = z.object({
  results: z.array(z.object({ id, outcome: z.enum(['done', 'changed', 'failed']) }).strict()),
}).strict();
export type WorkbenchBatchResult = z.infer<typeof WorkbenchBatchResultSchema>;
