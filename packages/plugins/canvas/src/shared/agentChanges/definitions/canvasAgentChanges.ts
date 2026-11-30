import { z } from 'zod';
import { ConversationExternalSenderSchema } from '@app/schemas';
import { CanvasElementIdSchema, CanvasCardSchema } from '../../model/definitions/canvasElement';
import {
  CanvasCommitResultSchema,
  CanvasOperationResultSchema,
} from '../../changeset/definitions/canvasCommands';

/**
 * 经外部命令行（`linnya tools call plugin_cli`）改画布的执行者：Host 在运行登记时冻结的入口与调用方自报名称。
 * 名称 Host 核实不了，只用于在改动组上标出“是谁改的”，任何批准、撤回或准入判断都不读它。
 * Linnya 自己的 Agent（含在 Shell 里运行 linnya-canvas）没有这一项。
 */
export const CanvasAgentExecutorSchema = ConversationExternalSenderSchema;
export type CanvasAgentExecutor = z.infer<typeof CanvasAgentExecutorSchema>;

export const CanvasAgentCardChangeSchema = z
  .object({
    id: CanvasElementIdSchema,
    kind: z.enum(['added', 'updated', 'deleted']),
    fields: z.array(z.string()),
  })
  .strict();
export const CanvasGroupWriteOutcomesSchema = z
  .object({
    /** 旧组没有持久化逐操作结果时明确说明缺信息，不把“未记录”当作没有跳过。 */
    complete: z.boolean(),
    skippedWrites: z.array(
      CanvasOperationResultSchema.omit({ status: true, fieldResults: true }).extend({
        requestId: z.string(),
        fields: z.array(z.string()).nullable(),
      })
    ),
  })
  .strict();

export const CanvasPendingApprovalSchema = z
  .object({
    id: z.string().min(1),
    groupId: z.string().min(1),
    requestId: z.string().min(1),
    reason: z.enum(['delete_threshold', 'arrange_threshold']),
    operationCount: z.number().int().nonnegative(),
    elementIds: z.array(CanvasElementIdSchema),
    baseSequence: z.number().int().nonnegative(),
    expectedRevisions: z.array(
      z.object({ id: CanvasElementIdSchema, revision: z.number().int().nonnegative() }).strict()
    ),
    deletedUserCardCount: z.number().int().nonnegative(),
    movedUserCardCount: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const CanvasGroupsRequestSchema = z
  .object({ documentId: z.string().min(1), viewId: z.string().min(1).optional() })
  .strict();
export const CanvasCloseGroupRequestSchema = z
  .object({ documentId: z.string().min(1), groupId: z.string().min(1) })
  .strict();
export const CanvasReviewRequestSchema = z
  .object({
    documentId: z.string().min(1),
    elementId: CanvasElementIdSchema,
    groupId: z.string().min(1).optional(),
  })
  .strict();
export const CanvasAgentGroupSchema = z
  .object({
    id: z.string().min(1),
    documentId: z.string().min(1),
    conversationId: z.string().nullable(),
    /** 外部命令行写入的组才有；null 是 Linnya 自己的 Agent。 */
    executor: CanvasAgentExecutorSchema.nullable(),
    runIds: z.array(z.string()),
    createdAt: z.number().int().nonnegative(),
    lastWriteAt: z.number().int().nonnegative(),
    writing: z.boolean(),
    reviewedElementIds: z.array(CanvasElementIdSchema),
    added: z.array(CanvasElementIdSchema),
    updated: z.array(CanvasElementIdSchema),
    deleted: z.array(CanvasElementIdSchema),
    changes: z.array(CanvasAgentCardChangeSchema),
    outcomes: CanvasGroupWriteOutcomesSchema,
    deletedCards: z.array(CanvasCardSchema),
    visibleDeletedCards: z.array(CanvasCardSchema),
    pendingApproval: CanvasPendingApprovalSchema.nullable(),
  })
  .strict();
export const CanvasAgentCommitResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('committed'), commit: CanvasCommitResultSchema }).strict(),
  z.object({ kind: z.literal('pending'), approval: CanvasPendingApprovalSchema }).strict(),
]);
export const CanvasWithdrawGroupRequestSchema = z
  .object({
    documentId: z.string().min(1),
    viewId: z.string().min(1),
    requestId: z.string().min(1).max(160),
    groupId: z.string().min(1),
    elementIds: z.array(CanvasElementIdSchema).min(1).optional(),
  })
  .strict();
export const CanvasResolveApprovalRequestSchema = z
  .object({
    documentId: z.string().min(1),
    viewId: z.string().min(1),
    requestId: z.string().min(1).max(160),
    pendingId: z.string().min(1),
    decision: z.enum(['allow', 'deny']),
  })
  .strict();
export const CanvasApprovalResolutionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('committed'), commit: CanvasCommitResultSchema }).strict(),
  z.object({ kind: z.literal('denied') }).strict(),
]);
export type CanvasPendingApproval = z.infer<typeof CanvasPendingApprovalSchema>;
export type CanvasAgentGroup = z.infer<typeof CanvasAgentGroupSchema>;
export type CanvasAgentCardChange = z.infer<typeof CanvasAgentCardChangeSchema>;
export type CanvasGroupWriteOutcomes = z.infer<typeof CanvasGroupWriteOutcomesSchema>;
export type CanvasAgentCommitResult = z.infer<typeof CanvasAgentCommitResultSchema>;
export type CanvasWithdrawGroupRequest = z.infer<typeof CanvasWithdrawGroupRequestSchema>;
export type CanvasResolveApprovalRequest = z.infer<typeof CanvasResolveApprovalRequestSchema>;
export type CanvasApprovalResolution = z.infer<typeof CanvasApprovalResolutionSchema>;

export const CanvasAgentRequestStatusSchema = z
  .object({
    requestId: z.string(),
    status: z.enum(['pending', 'committed', 'denied', 'replaced', 'withdrawn', 'closed']),
    pendingId: z.string().nullable(),
    commit: CanvasCommitResultSchema.nullable(),
  })
  .strict();
export type CanvasAgentRequestStatus = z.infer<typeof CanvasAgentRequestStatusSchema>;
export const CanvasAgentReceiptQueryResultSchema = z
  .object({ documentId: z.string(), receipt: CanvasAgentRequestStatusSchema.nullable() })
  .strict();
export type CanvasAgentReceiptQueryResult = z.infer<typeof CanvasAgentReceiptQueryResultSchema>;
