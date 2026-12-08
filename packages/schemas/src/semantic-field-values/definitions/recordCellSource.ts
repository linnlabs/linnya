import { z } from 'zod';

// 只有生成依据可由调用者提供；记录时刻由 Host 在提交值的事务内补入。
export const SemanticRecordGeneratedSourceSchema = z.strictObject({
  kind: z.literal('generation'), batchId: z.string(), settingsRevision: z.int(),
  inputRevision: z.int(), modelId: z.string(),
});
const time = { writtenAt: z.int().optional() };
export const SemanticRecordCellSourceSchema = z.discriminatedUnion('kind', [
  SemanticRecordGeneratedSourceSchema.extend(time),
  z.strictObject({ kind: z.literal('user'), ...time }),
  z.strictObject({ kind: z.literal('run'), runId: z.string(), toolCallId: z.string().optional(), ...time }),
]);
