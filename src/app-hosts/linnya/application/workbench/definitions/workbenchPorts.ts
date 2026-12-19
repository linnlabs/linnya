import type { ProjectWorkItems } from '@linnya/plugin-host-contract/backend/projectWorkItems';
import type { RecentProjectOutput } from 'src/domains/action-ledger';
import type { ConversationActivityListPorts } from '../../conversation-activity';
import type { ConversationControlMessageWindow } from '../../conversation-control';
import type { ConversationDecisions } from '../../conversation-decisions';
import type { ConversationDelegationReader } from '../../conversation-delegation/definitions/conversationDelegation';
import type { ScheduledTaskRecord } from '../../scheduled-tasks';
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

/** 启用的插件贡献的工作项；没有启用任何来源时为 null，与“项目没有来源”分开。 */
export interface WorkbenchWorkItemReader {
  read(projectIds: readonly string[]): Promise<readonly ProjectWorkItems[] | null>;
}

export interface WorkbenchPorts {
  readonly now: () => number;
  readonly listProjects: () => readonly WorkbenchProjectFacts[];
  readonly activity: ConversationActivityListPorts;
  readonly runs: {
    readRunFacts(runIds: readonly string[]): ReadonlyMap<string, WorkbenchRunFacts>;
    readConversationTitles(conversationIds: readonly string[]): ReadonlyMap<string, string>;
    readExecutingCalls(runIds: readonly string[]): ReadonlyMap<string, readonly WorkbenchExecutingCall[]>;
  };
  readonly readMessageTail: (conversationId: string) => Promise<ConversationControlMessageWindow>;
  readonly listSchedules: () => readonly ScheduledTaskRecord[];
  readonly workItems: WorkbenchWorkItemReader;
  readonly readOutputs: (projectIds: readonly string[], perProject: number) => readonly RecentProjectOutput[];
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
