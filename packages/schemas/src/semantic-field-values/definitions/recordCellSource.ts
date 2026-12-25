import { z } from 'zod';
import { NonEmptyStringSchema } from '../../scalar-schemas';

// 调用方只能附带生成依据或自动化批次，用户、运行身份和写入时刻由宿主提供。
export const SemanticRecordGeneratedSourceSchema = z.strictObject({
  kind: z.literal('generation'), batchId: z.string(), settingsRevision: z.int(),
  inputRevision: z.int(), modelId: z.string(),
});
export const SemanticRecordAutomationSourceSchema = z.strictObject({
  kind: z.literal('automation'),
  sourceId: NonEmptyStringSchema,
  sourceLabel: NonEmptyStringSchema.optional(),
  ruleId: NonEmptyStringSchema,
  batchId: NonEmptyStringSchema,
});
export const SemanticRecordSuppliedSourceSchema = z.discriminatedUnion('kind', [
  SemanticRecordGeneratedSourceSchema,
  SemanticRecordAutomationSourceSchema,
]);
const time = { writtenAt: z.int().optional() };
export const SemanticRecordCellSourceSchema = z.discriminatedUnion('kind', [
  SemanticRecordGeneratedSourceSchema.extend(time),
  SemanticRecordAutomationSourceSchema.extend(time),
  z.strictObject({ kind: z.literal('user'), ...time }),
  z.strictObject({ kind: z.literal('plugin'), pluginId: z.string(), ...time }),
  z.strictObject({ kind: z.literal('external'), runId: z.string().optional(), toolCallId: z.string().optional(), ...time }),
  z.strictObject({ kind: z.literal('run'), runId: z.string(), toolCallId: z.string().optional(), ...time }),
]);
