import { z } from 'zod';

/**
 * 决策卡：Agent 在对话里提给人拍板的一件事。
 *
 * 它和 `ask` 是两件事：`ask` 暂停运行、当场收集信息；决策卡带方案、依据和推荐，提出后运行照常继续或结束。
 * 它也不是授权：选了方案不等于批准命令，也不等于通过任务验收。
 * 卡片属于发起它的对话，随对话和那次运行一起保留、截断或删除。
 */

const text = (max: number) => z.string().trim().min(1).max(max);

export const DecisionOptionSchema = z.object({
  id: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),
  label: text(80),
  /** 选它会怎样；让人不点开材料也能比较。 */
  detail: text(600).nullable(),
}).strict();
export type DecisionOption = z.infer<typeof DecisionOptionSchema>;

/** 图片按内容摘要固定：文件后来被改写，卡片要能说明看到的已不是当时那张。 */
export const DecisionImageRefSchema = z.object({
  path: z.string().regex(/^conversation:\/.+/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
export type DecisionImageRef = z.infer<typeof DecisionImageRefSchema>;

export const DecisionMaterialSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('image'), title: text(120), image: DecisionImageRefSchema }).strict(),
  z.object({
    kind: z.literal('comparison'), title: text(120),
    before: DecisionImageRefSchema, after: DecisionImageRefSchema,
  }).strict(),
  z.object({
    kind: z.literal('document'), title: text(200),
    /** 文档按节点身份定位；路径只用于显示，改名或移动后仍指向同一份。 */
    node_id: z.string().min(1), path: z.string().regex(/^workspace:\/.+/),
    /** 提卡时的版本；文档类型没有版本时为 null，此时无法判断材料是否变过。 */
    version: z.string().min(1).nullable(),
  }).strict(),
]);
export type DecisionMaterial = z.infer<typeof DecisionMaterialSchema>;

/** 材料此刻的可用性，读取时现算，不落库。 */
export const DecisionMaterialStateSchema = z.enum(['current', 'changed', 'missing']);
export type DecisionMaterialState = z.infer<typeof DecisionMaterialStateSchema>;

/** 变更和缺失都需要重看，界面提示与服务端接纳共用这一判断。 */
export function hasStaleDecisionMaterials(states: readonly DecisionMaterialState[]): boolean {
  return states.some(state => state !== 'current');
}

const MaterialsRevisionSchema = z.string().min(1);

export const DecisionProposalSchema = z.object({
  title: text(120),
  /** 要改什么。 */
  change: text(4000),
  /** 打算怎么改。 */
  approach: text(4000).nullable(),
  /** 为什么。 */
  reason: text(4000),
  options: z.array(DecisionOptionSchema).min(2).max(6),
  recommended_option_id: z.string().min(1).nullable(),
  /** 不等答复时 Agent 先怎么做；null 表示它等这个决定。 */
  meanwhile: text(600).nullable(),
  materials: z.array(DecisionMaterialSchema).max(8),
}).strict().superRefine((proposal, context) => {
  const ids = new Set(proposal.options.map(option => option.id));
  if (ids.size !== proposal.options.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Option ids must be unique' });
  }
  if (proposal.recommended_option_id !== null && !ids.has(proposal.recommended_option_id)) {
    context.addIssue({
      code: z.ZodIssueCode.custom, path: ['recommended_option_id'], message: 'Recommended option must be one of the options',
    });
  }
});
export type DecisionProposal = z.infer<typeof DecisionProposalSchema>;

/** open 以外都是终点；被替换的卡指向新卡，旧选择不会带到新卡上。 */
export const DecisionStatusSchema = z.enum(['open', 'answered', 'withdrawn', 'replaced']);
export type DecisionStatus = z.infer<typeof DecisionStatusSchema>;

/** 现在轮到谁处理。被派对话的卡先归主控；主控转交、或已不能处理时归用户。 */
export const DecisionResponsibleSchema = z.enum(['user', 'lead']);
export type DecisionResponsible = z.infer<typeof DecisionResponsibleSchema>;

export const DecisionAnswerSchema = z.object({
  option_id: z.string().min(1),
  note: z.string().trim().min(1).max(4000).nullable(),
  answered_by: z.enum(['user', 'lead']),
  answered_at: z.number().int().nonnegative(),
  /** 选定、送达、执行是三件事：这里只说答复有没有进入原对话。 */
  delivery: z.enum(['pending', 'delivered', 'failed']),
}).strict();
export type DecisionAnswer = z.infer<typeof DecisionAnswerSchema>;

/** 主控转交时附的建议；写入和读取同一条长度合同，否则写得进、读不出。 */
export const DecisionRecommendationSchema = text(4000);

export const DecisionCardSchema = z.object({
  id: z.string().min(1),
  conversation_id: z.string().min(1),
  project_id: z.string().min(1).nullable(),
  /** 发起它的根运行；卡片在对话里跟着这一轮回复显示。 */
  run_id: z.string().min(1),
  created_at: z.number().int().nonnegative(),
  status: DecisionStatusSchema,
  responsible: DecisionResponsibleSchema,
  proposal: DecisionProposalSchema,
  /** 与 `proposal.materials` 同序。 */
  material_states: z.array(DecisionMaterialStateSchema),
  /** 服务端根据此卡全部材料的当前版本计算，调用者只原样回传。 */
  materials_revision: MaterialsRevisionSchema,
  replaced_by: z.string().min(1).nullable(),
  /** 主控转交时引用原卡并附自己的意见，不产生第二张能回答的卡。 */
  forward: z.object({
    conversation_id: z.string().min(1),
    run_id: z.string().min(1),
    recommendation: DecisionRecommendationSchema,
    forwarded_at: z.number().int().nonnegative(),
  }).strict().nullable(),
  answer: DecisionAnswerSchema.nullable(),
}).strict();
export type DecisionCard = z.infer<typeof DecisionCardSchema>;

/** 汇总、角标和通知只需要待办事实，读取它们无需打开材料。 */
export const PendingDecisionSchema = DecisionCardSchema.pick({
  id: true, conversation_id: true, project_id: true, run_id: true, created_at: true,
}).extend({
  status: z.literal('open'),
  responsible: z.literal('user'),
  title: DecisionProposalSchema.shape.title,
  recommended_label: DecisionOptionSchema.shape.label.nullable(),
  forward: DecisionCardSchema.shape.forward.unwrap().pick({ conversation_id: true, forwarded_at: true }).nullable(),
});
export type PendingDecision = z.infer<typeof PendingDecisionSchema>;

/** 一段对话里要显示的卡：它自己发的，加上转交到它这里的。 */
export const DecisionCardListSchema = z.object({ cards: z.array(DecisionCardSchema) }).strict();
export type DecisionCardList = z.infer<typeof DecisionCardListSchema>;

export const DecisionAnswerRequestSchema = z.object({
  option_id: z.string().min(1),
  note: z.string().trim().min(1).max(4000).nullable(),
  /** 只有在看到材料变化后仍要选定才回传看到的版本，普通提交为 null。 */
  materials_revision: MaterialsRevisionSchema.nullable(),
}).strict();
export type DecisionAnswerRequest = z.infer<typeof DecisionAnswerRequestSchema>;

/** 同一张卡只收第一份答复；其余结果都带回当前卡片，界面据此显示事实。 */
export const DecisionAnswerResponseSchema = z.object({
  outcome: z.enum(['accepted', 'already_answered', 'not_open', 'materials_changed']),
  card: DecisionCardSchema,
}).strict();
export type DecisionAnswerResponse = z.infer<typeof DecisionAnswerResponseSchema>;
