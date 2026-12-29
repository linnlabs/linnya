import { z } from 'zod';
import { DataEntryResultSchema } from './data-entry';
import { NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';

export const INBOX_AUTOMATION = 'inbox:automation';
const id = TrimmedStringSchema.max(256);
export const InboxFieldSchema = z.enum([
  'id', 'title', 'summary', 'sender', 'url', 'source', 'external_id', 'occurred_at',
]);
export type InboxField = z.infer<typeof InboxFieldSchema>;

// 只传选中的原件字段。目标列含义、类型和可写性由接收插件解释。
const mapping = z.strictObject({ from: InboxFieldSchema, to: id });
export const InboxRuleSpecSchema = z.strictObject({
  name: id, source: id, account: id,
  plugin_id: id, target_id: id, rule_id: id,
  mappings: z.array(mapping).min(1).max(24).refine(rows => new Set(rows.map(row => row.to)).size === rows.length),
});
export type InboxRuleSpec = z.infer<typeof InboxRuleSpecSchema>;
// 显示名称取自接收方已确认的预览，提议草稿时不能由调用方冒填。
export const InboxRuleDetailsSchema = InboxRuleSpecSchema.extend({
  destination: z.strictObject({ target: z.string().optional(), rule: id }).optional(),
});
export const InboxRuleSchema = InboxRuleDetailsSchema.extend({
  id, project_id: id, state: z.enum(['draft', 'enabled', 'paused', 'removed']),
  version: NonNegativeIntegerSchema, created_at: NonNegativeIntegerSchema,
});
export type InboxRule = z.infer<typeof InboxRuleSchema>;
export const InboxWorkSchema = z.strictObject({
  id, project_id: id, item_id: id, subscription_id: id, title: z.string(),
  state: z.enum(['queued', 'running', 'committed', 'rejected', 'uncertain', 'verified', 'dismissed', 'cancelled']),
  attempt: NonNegativeIntegerSchema, created_at: NonNegativeIntegerSchema, updated_at: NonNegativeIntegerSchema,
  result: DataEntryResultSchema.nullable(), reason: z.string().nullable(),
});
export type InboxWork = z.infer<typeof InboxWorkSchema>;

const project = { project_id: id };
const rule = { ...project, subscription_id: id, version: NonNegativeIntegerSchema };
const work = { ...project, work_id: id, attempt: NonNegativeIntegerSchema };
export const InboxAutomationRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list'), ...project, item_id: id.optional(), cursor: id.optional() }),
  z.strictObject({ action: z.literal('propose'), ...project, spec: InboxRuleSpecSchema }),
  z.strictObject({ action: z.literal('preview'), ...rule, item_id: id }),
  z.strictObject({ action: z.literal('enable'), ...rule, item_id: id, binding: id }),
  z.strictObject({ action: z.enum(['pause', 'remove']), ...rule }),
  z.strictObject({ action: z.enum(['check', 'retry', 'verify', 'dismiss']), ...work }),
]);
export type InboxAutomationRequest = z.infer<typeof InboxAutomationRequestSchema>;
export const InboxAutomationResponseSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('list'), rules: z.array(InboxRuleSchema), jobs: z.array(InboxWorkSchema), next_cursor: id.nullable() }),
  z.strictObject({ kind: z.literal('rule'), rule: InboxRuleSchema }),
  z.strictObject({ kind: z.literal('preview'), result: DataEntryResultSchema, binding: id.nullable(), also_delivers: z.boolean() }),
  z.strictObject({ kind: z.literal('job'), job: InboxWorkSchema }),
  z.strictObject({ kind: z.literal('error'), code: z.enum([
    'project_unavailable', 'conflict', 'invalid_sample', 'invalid_cursor', 'duplicate', 'preview_required', 'retry_unavailable',
  ]) }),
]);
export type InboxAutomationResponse = z.infer<typeof InboxAutomationResponseSchema>;
