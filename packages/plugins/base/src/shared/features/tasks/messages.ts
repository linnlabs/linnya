import { z } from 'zod';
const id = z.string().min(1);
export const taskInvoke = 'base:tasks';
export const strandedTasksSchema = z.strictObject({
  doing: z.int().nonnegative(),
  review: z.int().nonnegative(),
  message: id,
});
const reviewTarget = z.strictObject({
  table: id,
  rowId: id,
  revision: z.int().nonnegative(),
  key: id,
});
/** 结束领取时 Renderer 已按同一份选项取得 Host 授权；后端原样转交，Host 校验两边一致。 */
export const claimEndOptions = z.strictObject({ notice: z.string().min(1), stopActiveRun: z.boolean() });
const claimEnd = { claimEnd: claimEndOptions.optional() };
/** 审核身份由后端从 Renderer 会话提取；请求中没有身份参数。 */
export const taskMessage = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('waiting'), projectId: id }),
  z.strictObject({ action: z.literal('notes'), table: id, rowId: id }),
  reviewTarget.extend({ action: z.literal('reclaim'), note: z.string().trim().optional(), ...claimEnd }),
  reviewTarget.extend({ action: z.literal('cancel'), note: z.string().trim().optional(), ...claimEnd }),
  // 通过时可以留一句话，不留也一步完成。
  reviewTarget.extend({ action: z.literal('approve'), note: z.string().trim().optional() }),
  reviewTarget.extend({ action: z.literal('return'), note: z.string().trim() }),
]);

const button = z.strictObject({
  visible: z.boolean(),
  disabled: z.boolean(),
  disabledReason: z.string().optional(),
});
export const taskRow = z.strictObject({
  rowId: id,
  claimantLabel: z.string().nullable(),
  claimedByOther: z.boolean().optional(),
  lastActivityAt: z.number().nullable(),
  reviewOutputs: z.strictObject({ documentIds: z.array(id), changedDocumentIds: z.array(id) }).optional(),
  handler: z
    .strictObject({
      kind: z.enum(['claimed', 'delivered']),
      agentLabel: z.string().nullable(),
      external: z.literal(true).optional(),
      conversationId: id,
      conversationTitle: z.string().nullable(),
      at: z.number().nullable(),
    })
    .optional(),
  actions: z.strictObject({
    reclaim: button.optional(),
    cancel: button.optional(),
    approve: button.optional(),
    return: button.optional(),
  }),
});
export const taskNote = z.strictObject({
  id,
  kind: z.enum(['return', 'submit', 'approve', 'release']),
  note: z.string(),
  createdAt: z.int().nullable(),
  authorKind: z.enum(['user', 'agent']),
  authorLabel: z.string().nullable(),
});
export const taskNotesReply = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), result: z.array(taskNote) }),
  z.object({ ok: z.literal(false), code: id, message: id }),
]);
export const taskReply = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), result: z.object({ version: z.int() }) }),
  z.object({ ok: z.literal(false), code: id, message: id, claimedByLabel: z.string().optional() }),
]);
