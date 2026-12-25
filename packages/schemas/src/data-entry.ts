import { z } from 'zod';
import { JsonRecordSchema } from './json-value';
import { NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';

const id = TrimmedStringSchema.max(256);
const target = z.strictObject({ pluginId: id, targetId: id, ruleId: id, batchId: id });
/** 项目和运行身份由宿主绑定。写入行为只能由已配置的规则决定。 */
export const DataEntryRequestSchema = z.discriminatedUnion('action', [
  target.extend({ action: z.literal('preview'), rows: z.array(JsonRecordSchema) }),
  target.extend({ action: z.literal('commit'), rows: z.array(JsonRecordSchema) }),
  target.extend({ action: z.literal('receipt') }),
]);
export type DataEntryRequest = z.infer<typeof DataEntryRequestSchema>;

const summary = z.strictObject({
  targetName: z.string().optional(),
  ruleName: id,
  sourceId: id,
  sourceLabel: z.string().optional(),
  createdCount: NonNegativeIntegerSchema,
  changedCount: NonNegativeIntegerSchema,
  unchangedCount: NonNegativeIntegerSchema,
});
export const DataEntryResultSchema = z.discriminatedUnion('status', [
  summary.extend({ status: z.literal('committed'), committedAt: z.number().int(), replayed: z.boolean() }),
  summary.extend({ status: z.literal('preview'), canCommit: z.boolean(), message: z.string().optional() }),
  z.strictObject({ status: z.literal('rejected'), code: id, message: z.string() }),
  z.strictObject({ status: z.literal('unconfirmed') }),
]);
export type DataEntryResult = z.infer<typeof DataEntryResultSchema>;
export const DataEntryDeliverySchema = target.extend({ result: DataEntryResultSchema });
export type DataEntryDelivery = z.infer<typeof DataEntryDeliverySchema>;
