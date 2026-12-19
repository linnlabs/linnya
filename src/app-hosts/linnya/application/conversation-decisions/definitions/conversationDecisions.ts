import type {
  DecisionAnswer,
  DecisionAnswerRequest,
  DecisionAnswerResponse,
  DecisionCard,
  DecisionImageRef,
  DecisionMaterial,
  DecisionMaterialState,
  DecisionProposal,
  DecisionStatus,
} from '@app/schemas/conversation-decisions';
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
  readonly createdAt: number;
  readonly status: DecisionStatus;
  readonly proposal: DecisionProposal;
  readonly replacedBy: string | null;
  readonly forward: DecisionCard['forward'];
  readonly answer: Omit<DecisionAnswer, 'delivery'> | null;
}

export type NewDecision = Pick<StoredDecision, 'id' | 'conversationId' | 'runId' | 'createdAt' | 'proposal'>;

/** 状态改动都只对 open 的卡生效，返回是否真的改到；先读后写之间别的窗口可能已经答复。 */
export interface ConversationDecisionStore {
  writeTransaction<T>(operation: () => T): T;
  insert(decision: NewDecision): void;
  get(id: string): StoredDecision | null;
  /** 这段对话自己发的，加上转交到它这里的；按提出时间排。 */
  listForConversation(conversationId: string): readonly StoredDecision[];
  listByOrigin(conversationIds: readonly string[]): readonly StoredDecision[];
  listOpen(): readonly StoredDecision[];
  close(id: string, change: { readonly runId: string; readonly replacedBy: string | null }): boolean;
  forward(id: string, forward: NonNullable<StoredDecision['forward']>): boolean;
  answer(id: string, answer: NonNullable<StoredDecision['answer']>): boolean;
}

export interface DecisionMaterialReader {
  /** 与材料同序。 */
  inspect(decision: Pick<StoredDecision, 'conversationId' | 'projectId'>, materials: readonly DecisionMaterial[]): Promise<DecisionMaterialState[]>;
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
  readonly runId: string;
  /** 这次运行冻结的权限。主控替人拿主意时，答复不能让收件对话超出它自己的权限。 */
  readonly commandPermission: RunDescriptor['commandPermission'];
}

export type DecisionRejectionCode =
  | 'invalid_proposal' | 'not_found' | 'not_open' | 'invalid_option'
  | 'not_lead' | 'already_forwarded' | 'materials_changed' | 'already_answered';

export type DecisionResult<T = DecisionCard> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: DecisionRejectionCode; readonly message: string };

/** 主控看到的卡：自己发的，和它直接派出的对话发的。 */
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
  answerAsUser(id: string, request: DecisionAnswerRequest): Promise<DecisionResult<DecisionAnswerResponse>>;
  listVisible(conversationId: string): Promise<readonly DecisionListing[]>;
  findVisible(conversationId: string, id: string): Promise<DecisionListing | null>;
  /** 一段对话里要显示的卡。 */
  listForConversation(conversationId: string): Promise<readonly DecisionCard[]>;
  /** 全部项目里等用户处理的卡，给工作台汇总用。 */
  listAwaitingUser(): Promise<readonly DecisionCard[]>;
  readImage(id: string, sha256: string): Promise<DecisionImageContent | null>;
}

/** 由派活与送达两个能力提供；缺任何一个都算不出该谁处理，或送不回答复。 */
export interface ConversationDecisionCollaborators {
  readonly delegations: ConversationDelegationReader;
  readonly deliveries: ConversationDeliveryPort;
}
