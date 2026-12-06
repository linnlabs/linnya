import { z } from 'zod';
import { DocumentReferenceMarkdownBindingSchema, JsonValueSchema } from '@app/schemas';
import {
  CanvasCardIdSchema,
  CanvasColorSchema,
  CanvasDocumentCardSchema,
  CanvasElementIdSchema,
  CanvasEndpointSchema,
  CanvasImageCardSchema,
  CanvasSectionCardSchema,
  CanvasTagIdSchema,
  CanvasTextCardSchema,
  CANVAS_CARD_TAG_LIMIT,
  CanvasTextDocumentSchema,
} from '../../model/definitions/canvasElement';

const finite = z.number().finite();
export const CanvasPatchSchema = z
  .object({
    x: finite.optional(),
    y: finite.optional(),
    width: finite.positive().optional(),
    height: finite.positive().optional(),
    color: CanvasColorSchema.optional(),
    locked: z.boolean().optional(),
    order: z.string().min(1).optional(),
    parentId: CanvasCardIdSchema.nullable().optional(),
    tags: z.array(CanvasTagIdSchema).max(CANVAS_CARD_TAG_LIMIT).optional(),
    status: CanvasTagIdSchema.nullable().optional(),
    data: z
      .union([
        CanvasTextCardSchema.shape.data,
        CanvasImageCardSchema.shape.data,
        CanvasDocumentCardSchema.shape.data,
        CanvasSectionCardSchema.shape.data,
      ])
      .optional(),
    from: CanvasEndpointSchema.optional(),
    to: CanvasEndpointSchema.optional(),
    direction: z.enum(['none', 'forward', 'both']).optional(),
    lineStyle: z.enum(['curve', 'straight']).optional(),
    linePattern: z.enum(['solid', 'dashed']).optional(),
    label: z.string().optional(),
  })
  .strict()
  .refine(patch => Object.keys(patch).length > 0, '至少修改一个字段');

const placement = {
  ref: z
    .string()
    .regex(/^\$[A-Za-z_][A-Za-z0-9_-]*$/)
    .optional(),
  width: finite.positive(),
  height: finite.positive(),
  x: finite.optional(),
  y: finite.optional(),
  near: z.string().min(1).optional(),
  side: z.enum(['right', 'left', 'top', 'bottom']).optional(),
  color: CanvasColorSchema.optional(),
  locked: z.boolean().optional(),
  parentId: z.string().min(1).optional(),
  tags: z.array(CanvasTagIdSchema).max(CANVAS_CARD_TAG_LIMIT).optional(),
  status: CanvasTagIdSchema.optional(),
};
export const CanvasCommandSchema = z.discriminatedUnion('op', [
  z
    .object({
      ...placement,
      op: z.literal('addText'),
      content: CanvasTextDocumentSchema,
      heightMode: z.enum(['auto', 'fixed']).optional(),
    })
    .strict(),
  z
    .object({ ...placement, op: z.literal('addImage'), data: CanvasImageCardSchema.shape.data })
    .strict(),
  z
    .object({
      ...placement,
      op: z.literal('addDocument'),
      data: CanvasDocumentCardSchema.shape.data,
    })
    .strict(),
  z
    .object({
      ...placement,
      op: z.literal('addSection'),
      title: CanvasSectionCardSchema.shape.data.shape.title,
      /** 已有的卡（ID 或本批 ref）一并归入新分区；分区围着它们建。 */
      members: z.array(z.string().min(1)).max(500).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('update'),
      id: z.string().min(1),
      baseRevision: z.number().int().nonnegative(),
      patch: CanvasPatchSchema,
    })
    .strict(),
  /**
   * 把一张文字卡原地换成指向某篇文档的文档卡：编号、位置、大小、分区、标签、角标与连线都不动，
   * 只换类型和正文，旧的对话引用按编号仍能定位。只有用户“存为文档”会发它，Agent CLI 不生成。
   */
  z
    .object({
      op: z.literal('convertToDocument'),
      id: z.string().min(1),
      baseRevision: z.number().int().nonnegative(),
      documentId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      op: z.literal('delete'),
      id: z.string().min(1),
      baseRevision: z.number().int().nonnegative().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('connect'),
      ref: placement.ref,
      from: z.union([z.string().min(1), CanvasEndpointSchema]),
      to: z.union([z.string().min(1), CanvasEndpointSchema]),
      label: z.string().default(''),
      direction: z.enum(['none', 'forward', 'both']).default('forward'),
      lineStyle: z.enum(['curve', 'straight']).default('curve'),
      linePattern: z.enum(['solid', 'dashed']).default('solid'),
      color: CanvasColorSchema.optional(),
      locked: z.boolean().optional(),
      fromSide: z.enum(['auto', 'top', 'right', 'bottom', 'left']).optional(),
      toSide: z.enum(['auto', 'top', 'right', 'bottom', 'left']).optional(),
    })
    .strict(),
]);
export const CanvasCommitRequestSchema = z
  .object({
    documentId: z.string().min(1),
    requestId: z.string().min(1).max(160),
    // 500 限制属于模型原始操作；一次排布会展开成更多元素更新，必须仍是同一事务。
    operations: z.array(CanvasCommandSchema),
    referenceBindings: z.array(DocumentReferenceMarkdownBindingSchema).optional(),
    layoutGroups: z.array(z.array(z.string().min(1)).min(1)).optional(),
    payloadIdentity: JsonValueSchema.optional(),
  })
  .strict();
export const CanvasRendererCommitRequestSchema = CanvasCommitRequestSchema.omit({
  referenceBindings: true,
  layoutGroups: true,
  payloadIdentity: true,
})
  .extend({
    viewId: z.string().min(1),
    historyGroupId: z.string().min(1).optional(),
  })
  .refine(request => request.operations.length > 0, '界面提交至少包含一个动作');
export const CanvasOperationFieldResultSchema = z
  .object({
    field: z.string().min(1),
    status: z.enum(['applied', 'skipped']),
    reason: z.string().nullable(),
  })
  .strict();
export const CanvasOperationResultSchema = z
  .object({
    index: z.number().int().nonnegative(),
    status: z.enum(['applied', 'skipped']),
    id: CanvasElementIdSchema.nullable(),
    reason: z.string().nullable(),
    // 实体级历史反转可能不提供字段粒度；正式内容写入始终提供，不能把缺省解释成没有跳过。
    fieldResults: z.array(CanvasOperationFieldResultSchema).optional(),
  })
  .strict();
export const CanvasCommitResultSchema = z
  .object({
    documentId: z.string(),
    requestId: z.string(),
    sequence: z.number().int().nonnegative(),
    results: z.array(CanvasOperationResultSchema),
    refs: z.record(z.string(), CanvasElementIdSchema),
  })
  .strict();
export type CanvasCommand = z.infer<typeof CanvasCommandSchema>;
export type CanvasCommitRequest = z.infer<typeof CanvasCommitRequestSchema>;
export type CanvasRendererCommitRequest = z.infer<typeof CanvasRendererCommitRequestSchema>;
export type CanvasCommitResult = z.infer<typeof CanvasCommitResultSchema>;
export type CanvasOperationFieldResult = z.infer<typeof CanvasOperationFieldResultSchema>;
export type CanvasOperationResult = z.infer<typeof CanvasOperationResultSchema>;
export type CanvasPatch = z.infer<typeof CanvasPatchSchema>;
