import { z } from 'zod';
import { BASE_DEFAULT_IMAGE_SHAPES } from '../../definitions/generation';
import { hasPerRowGenerationSource } from './inputTypes';
import type {
  BaseGenerationSettings,
  BaseRecoverableGenerationBatch,
  BaseGenerationStart,
  BaseGenerationProgress,
  BaseStalePage,
} from '../../definitions/generation';

export const generationChannel = 'base:generation';
export const generationChanged = 'base:generation-changed';
const id = z.string().min(1);
const ids = z
  .array(id)
  .nonempty()
  .refine(list => new Set(list).size === list.length);
const count = z.int().positive().max(500);
// 依据列可以为空：图片生成可以只靠每行的参考图；有没有逐行来源由下面的 refine 判定。
const inputColumnIds = z.array(id).refine(list => new Set(list).size === list.length);
const template = { template: z.string().trim().min(1), inputColumnIds };
const textSettings = z.strictObject({ kind: z.literal('text'), ...template });
const sizeShape = z.strictObject({ kind: z.literal('size'), size: id });
const ratioShape = z.strictObject({ kind: z.literal('aspect_ratio'), aspectRatio: id });
const imageSettings = z.strictObject({
  kind: z.literal('image'),
  ...template,
  count: z.int().min(1).max(4),
  shape: z.discriminatedUnion('kind', [sizeShape, ratioShape]),
  referenceColumnId: id.optional(),
  referenceFieldId: id.optional(),
});
// 这条校验消息只回给命令行与 Agent 的建列、保存设置请求（界面弹窗有自己的中英文案），按约定用英文。
const perRowSource = {
  message: 'Choose at least one input column; image generation may use a reference image column instead.',
  path: ['inputColumnIds'],
};
export const settingsSchema = z
  .discriminatedUnion('kind', [textSettings, imageSettings])
  .refine(hasPerRowGenerationSource, perRowSource) satisfies z.ZodType<BaseGenerationSettings>;
// 默认值只在写入设置时确定；读取旧列或提交生成时始终使用表中保存的具体值。
export const settingsInputSchema = z.discriminatedUnion('kind', [
  textSettings,
  imageSettings.extend({
    shape: z.discriminatedUnion('kind', [
      sizeShape.extend({ size: id.default(BASE_DEFAULT_IMAGE_SHAPES.size.size) }),
      ratioShape.extend({
        aspectRatio: id.default(BASE_DEFAULT_IMAGE_SHAPES.aspect_ratio.aspectRatio),
      }),
    ]),
  }),
]).refine(hasPerRowGenerationSource, perRowSource);
export const generationDefinition = z.strictObject({
  revision: z.int().positive(),
  settings: settingsSchema,
});
const table = { containerId: id };
const target = { ...table, columnId: id };
const batch = { ...table, batchId: id };
const referenceImageField = z.strictObject({ id, name: z.string().min(1) });
export type ReferenceImageField = z.infer<typeof referenceImageField>;
export const referenceImageFields = z.array(referenceImageField);
const scope = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sample'), limit: count.optional() }),
  z.strictObject({ kind: z.literal('regenerateCell'), rowId: id }),
  z.strictObject({ kind: z.literal('selected'), rowIds: ids.max(500) }),
  z.strictObject({ kind: z.enum(['all', 'empty', 'stale']) }),
]);
export const generationMessage = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('configure'),
    ...target,
    expectedLayoutRevision: z.int().nonnegative(),
    settings: settingsInputSchema,
  }),
  z.strictObject({ op: z.literal('listRecoverable'), ...table }),
  z.strictObject({
    op: z.literal('suggestColumnName'),
    ...table,
    candidates: z.array(z.string().min(1).max(300)).min(1).max(20),
  }),
  z.strictObject({ op: z.literal('listReferenceImageFields'), ...target }),
  z.strictObject({ op: z.literal('submit'), ...target, viewId: id.optional(), scope }),
  z.strictObject({
    op: z.literal('stale'),
    ...target,
    viewId: id.optional(),
    offset: z.int().nonnegative(),
    limit: count,
  }),
  z.strictObject({ op: z.literal('staleRows'), ...target, viewId: id.optional(), rowIds: ids.max(500) }),
  z.strictObject({ op: z.literal('retry'), ...batch, rowIds: ids.max(500) }),
  z.strictObject({ op: z.literal('cancelItem'), ...batch, rowId: id }),
  z.strictObject({ op: z.enum(['stop', 'progress', 'release', 'resume']), ...batch }),
]);
export type GenerationMessage = z.infer<typeof generationMessage>;
export const generationItem = z.discriminatedUnion('state', [
  z.strictObject({ id, state: z.enum(['queued', 'running', 'completed', 'not_started']) }),
  z.strictObject({
    id,
    state: z.literal('skipped'),
    reason: z.enum(['manual_value', 'row_changed', 'row_unavailable', 'settings_changed']),
  }),
  z.strictObject({
    id,
    state: z.literal('failed'),
    message: z.string().min(1).optional(),
    reason: z.enum([
      'text_generation.model_not_configured',
      'image_generation.model_not_configured',
      'cancelled',
      'network',
      'provider_rejected',
      'image_shape_mismatch',
      'invalid_response',
      'writeback_failed',
    ]),
  }),
]);
export const generationProgress = z.strictObject({
  state: z.enum(['running', 'stopping', 'finished', 'stopped', 'consecutive_failures']),
  inFlightCount: z.int().nonnegative(),
  items: z.array(generationItem),
}) satisfies z.ZodType<BaseGenerationProgress>;
export const recoverableBatch = z.strictObject({
  batchId: id,
  columnId: id,
  kind: z.enum(['text', 'image']),
  viewId: id.optional(),
  scope,
  progress: generationProgress,
  actions: z.strictObject({ stop: z.boolean(), resume: z.boolean(), retry: z.boolean() }),
}) satisfies z.ZodType<BaseRecoverableGenerationBatch>;
export const generationStart = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('started'), batchId: id }),
  z.strictObject({ status: z.literal('nothing_to_generate'), items: z.array(generationItem) }),
  z.strictObject({ status: z.enum(['cancelled', 'invalid_request', 'user_interface_required']) }),
]) satisfies z.ZodType<BaseGenerationStart>;
export const stalePage = z.strictObject({
  rows: z.array(
    z.strictObject({ rowId: id, inputsChanged: z.boolean(), settingsChanged: z.boolean() })
  ),
  nextOffset: z.int().nullable(),
}) satisfies z.ZodType<BaseStalePage>;
