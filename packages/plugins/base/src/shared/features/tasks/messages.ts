import { z } from 'zod';
const id = z.string().min(1);
export const taskInvoke = 'base:tasks';
const reviewTarget = z.strictObject({
  table: id,
  rowId: id,
  revision: z.int().nonnegative(),
  key: id,
});
/** 审核身份由后端从 Renderer 会话提取；请求中没有身份参数。 */
export const taskMessage = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('waiting'), projectId: id }),
  z.strictObject({ action: z.literal('notes'), table: id, rowId: id }),
  reviewTarget.extend({ action: z.literal('claim') }),
  reviewTarget.extend({ action: z.literal('release') }),
  reviewTarget.extend({ action: z.literal('submit'), note: z.string().optional() }),
  reviewTarget.extend({ action: z.literal('reclaim'), note: z.string().trim().optional() }),
  reviewTarget.extend({ action: z.literal('approve') }),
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
  actions: z.strictObject({
    claim: button,
    submit: button,
    release: button,
    reclaim: button.optional(),
    approve: button.optional(),
    return: button.optional(),
  }),
});
export const taskNote = z.strictObject({
  id,
  kind: z.enum(['return', 'submit']),
  note: z.string(),
  createdAt: z.int().nullable(),
  authorLabel: z.string().nullable().optional(),
});
export const taskNotesReply = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), result: z.array(taskNote) }),
  z.object({ ok: z.literal(false), code: id, message: id }),
]);
export const taskReply = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), result: z.object({ version: z.int() }) }),
  z.object({ ok: z.literal(false), code: id, message: id, claimedByLabel: z.string().optional() }),
]);
