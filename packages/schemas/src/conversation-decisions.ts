import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';
import { z } from 'zod';
import { ConversationExternalSenderSchema } from './conversation/external-sender';
import { ConversationFileLocatorSchema, HostFileLocatorSchema } from './file-locator';

/**
 * 决策卡：Agent 在对话里提给人拍板的一件事。
 *
 * 它和 `ask` 是两件事：`ask` 暂停运行、当场收集信息；决策卡带方案、依据和推荐，提出后运行照常继续或结束。
 * 它也不是授权：选了方案不等于批准命令，也不等于通过任务验收。
 * 卡片属于发起它的对话，随对话和那次运行一起保留、截断或删除。
 */

const text = (max: number) => TrimmedStringSchema.max(max);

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

/** `href` 是正文里写的地址，`title` 是图片替代文字或链接文字。 */
const reference = { href: text(4096), title: z.string().trim().max(200) };

/**
 * 说明正文里引用到的图片和文件。提卡时由 Host 从 Markdown 里找出并固定，之后变了能提醒重看；
 * 网页内容由对方服务器决定，不在其中，按普通链接打开。
 */
export const DecisionMaterialSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('image'), ...reference, image: DecisionImageRefSchema }).strict(),
  z.object({
    kind: z.literal('document'), ...reference,
    /** 文档按节点身份定位；路径只用于显示，改名或移动后仍指向同一份。 */
    node_id: NonEmptyStringSchema, path: z.string().regex(/^workspace:\/.+/),
    /** 提卡时的版本。文档类型没有版本、或内容本来就随工作不断更新（例如任务表）时为 null，不判断是否变过。 */
    version: NonEmptyStringSchema.nullable(),
  }).strict(),
  z.object({
    /** 真实文件，例如 HTML 预览或 Markdown。只认入口文件，不追踪它引用的资源。 */
    kind: z.literal('file'), ...reference,
    locator: z.union([ConversationFileLocatorSchema, HostFileLocatorSchema]),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }).strict(),
]);
export type DecisionMaterial = z.infer<typeof DecisionMaterialSchema>;

/**
 * 正文里的地址与 `materials[].href` 用同一种写法比较：两端的 Markdown 解析器对中文和空格的编码不同，
 * `./a.html` 与 `a.html` 也是同一个文件。
 */
export function normalizeDecisionHref(href: string): string {
  let decoded = href;
  try {
    decoded = decodeURI(href);
  } catch {
    // 单独的百分号不是编码，按原文比较。
  }
  return decoded.trim().replace(/^(?:\.\/)+/u, '');
}

/** 材料此刻的可用性，读取时现算，不落库。 */
export const DecisionMaterialStateSchema = z.enum(['current', 'changed', 'missing']);
export type DecisionMaterialState = z.infer<typeof DecisionMaterialStateSchema>;

/** 变更和缺失都需要重看，界面提示与服务端接纳共用这一判断。 */
export function hasStaleDecisionMaterials(states: readonly DecisionMaterialState[]): boolean {
  return states.some(state => state !== 'current');
}

const MaterialsRevisionSchema = NonEmptyStringSchema;

export const DecisionProposalSchema = z.object({
  title: text(120),
  /** Markdown 说明，写什么由提卡的一方按需要定：文字、图片、链接、表格、代码块都可以。 */
  body: text(20_000),
  options: z.array(DecisionOptionSchema).min(2).max(6),
  recommended_option_id: NonEmptyStringSchema.nullable(),
  /** 不等答复时 Agent 先怎么做；null 表示它等这个决定。 */
  meanwhile: text(600).nullable(),
  /** 说明里引用到的图片、文档和文件，每个地址一项。 */
  materials: z.array(DecisionMaterialSchema).max(40),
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
  /** null 表示几个方案都没选，`note` 里是答复人的要求。 */
  option_id: NonEmptyStringSchema.nullable(),
  note: TrimmedStringSchema.max(4000).nullable(),
  answered_by: z.enum(['user', 'lead']),
  answered_at: NonNegativeIntegerSchema,
  /** 选定、送达、执行是三件事：这里只说提卡的一方拿到答复没有。外部 Agent 的卡以它读取答复为准。 */
  delivery: z.enum(['pending', 'delivered', 'failed']),
}).strict();
export type DecisionAnswer = z.infer<typeof DecisionAnswerSchema>;

/** 主控转交时附的建议；写入和读取同一条长度合同，否则写得进、读不出。 */
export const DecisionRecommendationSchema = text(4000);

export const DecisionCardSchema = z.object({
  id: NonEmptyStringSchema,
  conversation_id: NonEmptyStringSchema,
  project_id: NonEmptyStringSchema.nullable(),
  /** 发起它的根运行；卡片在对话里跟着这一轮回复显示。 */
  run_id: NonEmptyStringSchema,
  created_at: NonNegativeIntegerSchema,
  status: DecisionStatusSchema,
  responsible: DecisionResponsibleSchema,
  /** 由外部 Agent 经命令行提出时是它的入口和自报名称，只用于展示；Linnya 对话里的 Agent 提的为 null。 */
  external_sender: ConversationExternalSenderSchema.nullable(),
  /** 提出它的那次运行用的 Agent，null 是默认 Agent。外部 Agent 提的看 `external_sender`。只用于展示。 */
  agent_id: NonEmptyStringSchema.nullable(),
  proposal: DecisionProposalSchema,
  /** 与 `proposal.materials` 同序。 */
  material_states: z.array(DecisionMaterialStateSchema),
  /** 服务端根据此卡全部材料的当前版本计算，调用者只原样回传。 */
  materials_revision: MaterialsRevisionSchema,
  replaced_by: NonEmptyStringSchema.nullable(),
  /** 主控转交时引用原卡并附自己的意见，不产生第二张能回答的卡。 */
  forward: z.object({
    conversation_id: NonEmptyStringSchema,
    run_id: NonEmptyStringSchema,
    recommendation: DecisionRecommendationSchema,
    forwarded_at: NonNegativeIntegerSchema,
  }).strict().nullable(),
  answer: DecisionAnswerSchema.nullable(),
}).strict();
export type DecisionCard = z.infer<typeof DecisionCardSchema>;

/** 汇总、角标和通知只需要待办事实，读取它们无需打开材料。 */
export const PendingDecisionSchema = DecisionCardSchema.pick({
  id: true, conversation_id: true, project_id: true, run_id: true, created_at: true, external_sender: true, agent_id: true,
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
  option_id: NonEmptyStringSchema.nullable(),
  note: TrimmedStringSchema.max(4000).nullable(),
  /** 只有在看到材料变化后仍要选定才回传看到的版本，普通提交为 null。 */
  materials_revision: MaterialsRevisionSchema.nullable(),
}).strict().superRefine((request, context) => {
  // 几个方案都不合适时不选，改为说明想要什么；没有选择又没有说明，提卡的一方无从继续。
  if (request.option_id === null && request.note === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['note'], message: 'A note is required when no option fits' });
  }
});
export type DecisionAnswerRequest = z.infer<typeof DecisionAnswerRequestSchema>;

/** 同一张卡只收第一份答复；其余结果都带回当前卡片，界面据此显示事实。 */
export const DecisionAnswerResponseSchema = z.object({
  outcome: z.enum(['accepted', 'already_answered', 'not_open', 'materials_changed']),
  card: DecisionCardSchema,
}).strict();
export type DecisionAnswerResponse = z.infer<typeof DecisionAnswerResponseSchema>;
