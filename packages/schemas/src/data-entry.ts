import { z } from 'zod';
import { JsonValueSchema } from './json-value';
import { NonBlankStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';

const id = TrimmedStringSchema.max(256);
// 在分发前拒绝空列名。格式错误不能进入接收事务，被误认为写入结果未确认。
export const DataEntryRowsSchema = z.array(z.record(NonBlankStringSchema, JsonValueSchema));
const target = z.strictObject({ pluginId: id, targetId: id, ruleId: id, batchId: id });
/** 项目和运行身份由宿主绑定。写入行为只能由已配置的规则决定。 */
export const DataEntryRequestSchema = z.discriminatedUnion('action', [
  target.extend({ action: z.literal('preview'), rows: DataEntryRowsSchema }),
  target.extend({ action: z.literal('commit'), rows: DataEntryRowsSchema, expectedBinding: id.optional() }),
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
  summary.extend({
    status: z.literal('preview'),
    canCommit: z.boolean(),
    /** 接收方标识本次预览的目标规则与版本。无此依据的动作只接受原有手动批次。 */
    binding: id.optional(),
    /** 没通过检查的问题数。为 0 而 canCommit 是 false，说明数据可用，只是规则尚未启用。 */
    issuesTotal: NonNegativeIntegerSchema,
    message: z.string().optional(),
  }),
  z.strictObject({ status: z.literal('rejected'), code: id, message: z.string() }),
  z.strictObject({ status: z.literal('unconfirmed') }),
]);
export type DataEntryResult = z.infer<typeof DataEntryResultSchema>;
export const DataEntryDeliverySchema = target.extend({ result: DataEntryResultSchema });
export type DataEntryDelivery = z.infer<typeof DataEntryDeliverySchema>;
