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
  reviewTarget.extend({ action: z.literal('approve') }),
  reviewTarget.extend({ action: z.literal('return'), note: z.string().trim().min(1) }),
]);
