import * as z from 'zod';
import { NonEmptyStringSchema } from './scalar-schemas';

/** 本轮运行实际采用的用途选择；这里只保存模型身份，不保存端点、凭据或调用权限。 */
export const ModelPurposeSnapshotSchema = z.strictObject({
  embeddingModelId: NonEmptyStringSchema.nullable(),
  pdfOcrModelId: NonEmptyStringSchema.nullable(),
  imageVisionModelId: NonEmptyStringSchema.nullable(),
  graphExtractionModelId: NonEmptyStringSchema.nullable(),
}).readonly();

export type ModelPurposeSnapshot = z.infer<typeof ModelPurposeSnapshotSchema>;
