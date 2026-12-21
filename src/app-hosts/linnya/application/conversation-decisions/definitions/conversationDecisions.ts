import type {
  DecisionAnswer,
  DecisionAnswerRequest,
  DecisionAnswerResponse,
  DecisionCard,
  DecisionImageRef,
  DecisionMaterialState,
  DecisionProposal,
  DecisionStatus,
  PendingDecision,
} from '@app/schemas/conversation-decisions';
import type { ConversationExternalSender } from '@app/schemas';
import type { ConversationDelegationReader } from '../../conversation-delegation/definitions/conversationDelegation';
import type { ConversationDeliveryPort } from '../../conversation-delivery/definitions/conversationDelivery';
import type { RunDescriptor } from '../../run-resumption';

/** 落库的事实。轮到谁处理、材料变没变、答复送没送到都随别处的事实变化，读取时现算，不存。 */
export interface StoredDecision {
  readonly id: string;
  readonly conversationId: string;
  readonly projectId: string | null;
  /** 发起它的根运行；这次运行被截断时卡片一起删除。 */
  readonly runId: string;
  /** 外部 Agent 经命令行提的卡。提卡的一方不在 Linnya 里运行，答复留在卡上等它来读，不送进对话。 */
  readonly externalSender: ConversationExternalSender | null;
  /** 提出它的那次运行用的 Agent，从运行记录读出，不随卡另存。 */
  readonly agentId: string | null;
  readonly createdAt: number;
  readonly status: DecisionStatus;
  readonly proposal: DecisionProposal;
  readonly replacedBy: string | null;
  readonly forward: DecisionCard['forward'];
  readonly answer: Omit<DecisionAnswer, 'delivery'> | null;
  /** 外部 Agent 读到答复的时间；对话里提的卡看送达登记，这里始终为空。 */
  readonly answerReadAt: number | null;
}

export type NewDecision = Pick<StoredDecision, 'id' | 'conversationId' | 'runId' | 'externalSender' | 'createdAt' | 'proposal'>;

/** 状态改动都只对 open 的卡生效，返回是否真的改到；先读后写之间别的窗口可能已经答复。 */
export interface ConversationDecisionStore {
  writeTransaction<T>(operation: () => T): T;
  insert(decision: NewDecision): void;
  get(id: string): StoredDecision | null;
  /** 这段对话自己发的，加上转交到它这里的；按提出时间排。 */
  listForConversation(conversationId: string): readonly StoredDecision[];
  listByOrigin(conversationIds: readonly string[]): readonly StoredDecision[];
  listExternalByProject(projectId: string): readonly StoredDecision[];
  listOpen(): readonly StoredDecision[];
  close(id: string, change: { readonly runId: string; readonly replacedBy: string | null }): boolean;
  forward(id: string, forward: NonNullable<StoredDecision['forward']>): boolean;
  answer(id: string, answer: NonNullable<StoredDecision['answer']>): boolean;
  /** 只记第一次读到的时间，返回这次是否记下。 */
  markAnswerRead(id: string, readAt: number): boolean;
}

export interface DecisionMaterialInspection {
  /** 与材料同序。 */
  readonly states: DecisionMaterialState[];
  readonly revision: string;
}

export interface DecisionMaterialReader {
  inspect(decision: Pick<StoredDecision, 'id' | 'conversationId' | 'projectId' | 'proposal'>): Promise<DecisionMaterialInspection>;
  /** 只在内容仍与提卡时一致才给字节；变过或没了都是 null。 */
  readImage(conversationId: string, image: DecisionImageRef): Promise<DecisionImageContent | null>;
}

export interface DecisionImageContent {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
}

/** 已由 Host 核对过的发起方：当前对话和它这次的根运行。 */
export interface DecisionCaller {
  readonly conversationId: string;
  readonly projectId: string | null;
  readonly runId: string;
  /** 由 Host 的外部工具入口绑定，不看命令参数。为 null 时是 Linnya 对话里的 Agent。 */
  readonly externalSender: ConversationExternalSender | null;
  /** 这次运行冻结的权限。主控替人拿主意时，答复不能让收件对话超出它自己的权限。 */
  readonly commandPermission: RunDescriptor['commandPermission'];
  /** 根运行用于归档，主控资格则须核对真正发出命令的运行，包括写事务内的复核。 */
  isLeadRun(): boolean;
}

export type DecisionRejectionCode =
  | 'invalid_proposal' | 'not_found' | 'not_open' | 'invalid_option'
  | 'materials_changed';

export type DecisionResult<T = DecisionCard> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: DecisionRejectionCode; readonly message: string };

/** 主控可见本对话发的卡，以及直接派出的对话中仍由它处理的卡。外部 Agent 可见当前项目里经外部入口提的卡。 */
export interface DecisionListing {
  readonly card: DecisionCard;
  /** 卡片来自派出的对话时给派活标题；自己发的为 null。 */
  readonly delegationTitle: string | null;
}

export interface ConversationDecisions {
  create(caller: DecisionCaller, proposal: DecisionProposal, replaces: string | null): Promise<DecisionResult>;
  withdraw(caller: DecisionCaller, id: string): Promise<DecisionResult>;
  forward(caller: DecisionCaller, id: string, recommendation: string): Promise<DecisionResult>;
  answerAsLead(caller: DecisionCaller, id: string, request: DecisionAnswerRequest): Promise<DecisionResult>;
  /** 用户在原对话、收到转交的对话或工作台里作答；谁都不能替用户调用。 */
  answerAsUser(
    id: string, request: DecisionAnswerRequest,
    /** 一并确认只涵盖清单里的项目和当时归用户的待办。直接打开单卡仍可随时回答。 */
    pendingInProject?: string,
  ): Promise<DecisionResult<DecisionAnswerResponse>>;
  listVisible(caller: DecisionCaller): Promise<readonly DecisionListing[]>;
  /** 外部 Agent 读到已有答复的卡时，同时记下它已读取。 */
  findVisible(caller: DecisionCaller, id: string): Promise<DecisionListing | null>;
  /**
   * 外部 Agent 等答复时反复读取，所以不核对材料；读到答复时同样记下已读取。
   * 不是外部 Agent 提的卡返回 null：那些卡的答复会送回原对话。
   */
  readExternal(id: string): StoredDecision | null;
  /** 一段对话里要显示的卡。 */
  listForConversation(conversationId: string): Promise<readonly DecisionCard[]>;
  /** 展开时才读取这一张卡的材料状态。 */
  readCard(id: string): Promise<DecisionCard | null>;
  /** 全部项目里等用户处理的卡，汇总和通知无需读取材料。 */
  listAwaitingUser(): Promise<readonly PendingDecision[]>;
  readImage(id: string, sha256: string): Promise<DecisionImageContent | null>;
}

/** 由派活与送达两个能力提供；缺任何一个都算不出该谁处理，或送不回答复。 */
export interface ConversationDecisionCollaborators {
  readonly delegations: ConversationDelegationReader;
  readonly deliveries: ConversationDeliveryPort;
}
