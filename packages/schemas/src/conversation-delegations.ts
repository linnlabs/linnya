import { z } from 'zod';

/**
 * 派活关系：一段对话（主控）把一件活派给另一段独立对话。
 *
 * 被派对话跑的是自己的前台根运行，`runs.parent_run_id` 仍只留给同一对话里的子运行；
 * 把跨对话关系写进去会让被派对话从运行列表、插话和恢复里消失。
 */

/** 同一项目里由派活启动、正在执行的运行上限。等用户回答或批准时不占。 */
export const DELEGATION_PROJECT_RUN_LIMIT = 3;

/** 每次派单或续接对应一次实际运行；用户后来自己发起的运行不算。 */
export const DelegationDispatchSchema = z.object({
  /** 请求编号。同号同内容重试返回原回执，不会再开一段对话或一次运行。 */
  request_id: z.string().min(1),
  kind: z.enum(['start', 'continue']),
  created_at: z.number().int().nonnegative(),
  /** accepted：Host 已记下、等对话能收；started：已有明确运行；failed：没能启动，原因在 failure。 */
  state: z.enum(['accepted', 'started', 'failed', 'cancelled']),
  run_id: z.string().min(1).nullable(),
  failure: z.string().min(1).nullable(),
}).strict();
export type DelegationDispatch = z.infer<typeof DelegationDispatchSchema>;

export const ConversationDelegationSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  title: z.string().trim().min(1).max(120),
  agent_id: z.string().min(1),
  /** 派它的对话已删除时为 null；被派对话照常存在。 */
  lead_conversation_id: z.string().min(1).nullable(),
  conversation_id: z.string().min(1),
  created_at: z.number().int().nonnegative(),
  dispatches: z.array(DelegationDispatchSchema).min(1),
}).strict();
export type ConversationDelegation = z.infer<typeof ConversationDelegationSchema>;

/** 侧栏折叠与首页标注“谁派的”只需要这份关系，不带运行明细。 */
export const ConversationDelegationLinkListSchema = z.object({
  links: z.array(z.object({
    conversation_id: z.string().min(1),
    lead_conversation_id: z.string().min(1),
  }).strict()),
}).strict();
export type ConversationDelegationLinkList = z.infer<typeof ConversationDelegationLinkListSchema>;
