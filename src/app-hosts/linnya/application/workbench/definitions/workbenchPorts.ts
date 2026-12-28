import type { ProjectWorkItemContribution } from '@linnya/plugin-host-contract/backend/projectWorkItems';
import type { RunExecutionOutcome } from '@linnlabs/linnkit/contracts';
import type { ConversationTerminalToolInteraction, JsonValue } from '@app/schemas';
import type { WorkbenchActivityQuery, WorkbenchActivitySegment } from '@app/schemas/workbench';
import type { RecentProjectOutput, RunOutputEntry } from 'src/domains/action-ledger';
import type { ConversationActivityListPorts } from '../../conversation-activity';
import type { ConversationControlMessageWindow, ConversationControlRunRecord, ConversationControlUseCase } from '../../conversation-control';
import type { ConversationDecisions, StoredDecision } from '../../conversation-decisions';
import type { ConversationDelegationReader } from '../../conversation-delegation/definitions/conversationDelegation';
import type { ScheduledTaskRecord } from '../../scheduled-tasks';
import type { ProjectStatusStore } from './projectStatus';
import type { ProgressDocumentStore } from './progressDocument';

export interface WorkbenchProjectFacts {
  readonly id: string;
  readonly name: string;
  readonly lastActiveAt: number;
}

/** 运行登记里工作台要用、而 conversation activity 不投影的几项。 */
export interface WorkbenchRunFacts {
  readonly agentId: string | null;
  readonly external: boolean;
  readonly scheduled: boolean;
  readonly errorCode: string | null;
  /** 等待用户时登记的交互身份，交给 `readPendingInteraction` 解释。 */
  readonly awaitingUser: unknown;
}

/** 断点里登记为正在执行的一次工具调用。参数是模型给的原文，只有 `projectRunStep` 能决定哪些可以显示。 */
export interface WorkbenchExecutingCall {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly argumentsJson: string;
  readonly startedAt: number;
}

export type ActivityWindow = WorkbenchActivityQuery & { project_id?: string };

export interface WorkbenchActivityIdentity {
  readonly projectName: string;
  readonly projectId: string;
  readonly conversationId: string;
  readonly title: string;
  readonly runId: string;
  readonly agentId: string | null;
}

export interface WorkbenchExecutionMetric extends WorkbenchActivityIdentity {
  readonly endedAt: number;
  readonly durationMs: number | null;
  readonly outcome: RunExecutionOutcome;
}

/** 还没结算的执行和强退前没能结算的执行都只有这一段尾部事实。 */
export interface WorkbenchExecutionTail extends WorkbenchActivityIdentity,
  Pick<ConversationControlRunRecord, 'status' | 'startedAt' | 'pausedAt'> {
  readonly resumedAt: number | null;
  readonly lastEventAt: number | null;
}

/** 已分段、尚未关联账本的工作记录，保留运行归属供跨项目核对。 */
export interface ActivitySegment {
  readonly identity: WorkbenchActivityIdentity;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly outcome: WorkbenchActivitySegment['outcome'];
}

export interface InteractionReply {
  readonly interactionId: string;
  readonly projectId: string;
  readonly conversationId: string;
  readonly conversationTitle: string;
  readonly at: number;
  readonly toolName: string;
  readonly form: JsonValue;
  readonly interaction: ConversationTerminalToolInteraction;
}

export interface UserDecisionAnswer extends Pick<StoredDecision, 'id' | 'conversationId' | 'proposal'> {
  readonly projectId: string;
  readonly answer: NonNullable<StoredDecision['answer']>;
}

export interface InactiveTaskPlugin {
  readonly name: string;
  readonly installed: boolean;
}

export interface WorkbenchPorts {
  readonly now: () => number;
  readonly listProjectIds: () => readonly string[];
  readonly listProjects: () => readonly WorkbenchProjectFacts[];
  readonly activity: ConversationActivityListPorts;
  readonly runs: {
    previousMetrics(query: ActivityWindow): Iterable<WorkbenchExecutionMetric>;
    readActivityMetrics(query: ActivityWindow): readonly WorkbenchExecutionMetric[];
    readActivityTails(query: ActivityWindow): readonly WorkbenchExecutionTail[];
    readRunFacts(runIds: readonly string[]): ReadonlyMap<string, WorkbenchRunFacts>;
    readConversationTitles(conversationIds: readonly string[]): ReadonlyMap<string, string>;
    readExecutingCalls(runIds: readonly string[]): ReadonlyMap<string, readonly WorkbenchExecutingCall[]>;
  };
  readonly loadRun: (runId: string) => ConversationControlRunRecord | null;
  readonly respond: ConversationControlUseCase['respond'];
  readonly readMessageTail: (conversationId: string) => Promise<ConversationControlMessageWindow>;
  readonly readInteractionReplies: (before: number, limit: number) => readonly InteractionReply[];
  readonly readDecisionAnswers: (before: number, limit: number) => readonly UserDecisionAnswer[];
  readonly pendingInboxCount: () => number;
  readonly listSchedules: () => readonly ScheduledTaskRecord[];
  /** 每次读取或审核都重查已启用的插件，避免把操作转交给已停用的来源。 */
  readonly workItems: () => readonly ProjectWorkItemContribution[];
  /** 有任务文件、但提供任务的插件没启用或没安装的项目。这些任务不在 `workItems` 里，不能当成没有。 */
  readonly inactiveTaskPlugins: () => ReadonlyMap<string, InactiveTaskPlugin>;
  readonly countOutputs: (projectIds: readonly string[], since: number) => ReadonlyMap<string, number>;
  readonly readOutputs: (projectIds: readonly string[], perProject: number) => readonly RecentProjectOutput[];
  /** 每个根运行的逐笔登记按时间升序，才能逐段归属并排除等用户时的改动。 */
  readonly readRunOutputs: (rootRunIds: readonly string[]) => readonly RunOutputEntry[];
  readonly readWindowOutputs: (projectIds: readonly string[], window: WorkbenchActivityQuery) => readonly RunOutputEntry[];
  readonly statuses: ProjectStatusStore;
  readonly progress: ProgressDocumentPorts;
  /** 归用户处理、仍待答的卡；被派对话转交上来的仍是同一张原卡，只给一份。 */
  readonly decisions: Pick<ConversationDecisions, 'listAwaitingUser'>;
  readonly delegations: Pick<ConversationDelegationReader, 'findByConversation'>;
  readonly reportFailure: (source: string, error: unknown) => void;
}

export interface ProgressDocumentPorts {
  readonly store: ProgressDocumentStore;
  /** 当前正文，含还没确认的修订。 */
  readonly readText: (documentId: string) => string;
  readonly countPendingRevisions: (documentIds: readonly string[]) => ReadonlyMap<string, number>;
}
