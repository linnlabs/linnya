import type { ConversationSelectedAgentId } from '@app/schemas';

/**
 * 一条讨论最近一次交给了谁。运行进行到哪一步不在这里，从运行登记读：
 * 用户在对话里点“继续”，同一次运行会接着跑完，另存一份状态就对不上了。
 */
export interface CommentAgentRunRecord {
  readonly documentId: string;
  readonly threadId: string;
  readonly agentId: ConversationSelectedAgentId;
  readonly conversationId: string;
  readonly runId: string;
  /**
   * 回复由谁写：`host` 是程序把最终回答写回，`agent` 是一次交多条时由 Agent 逐条回复。
   * 交出去时定下，不按还剩几条推断：一批里其余几条被删掉，剩下的那条也不能改成写最终回答。
   */
  readonly replyBy: 'host' | 'agent';
  readonly startedAt: number;
  /** null 是还没了结。`replied` 已有回复，`no_reply` 运行完成但没有回复。 */
  readonly outcome: CommentAgentRunOutcome | null;
}

export type CommentAgentRunOutcome = 'replied' | 'no_reply';

export interface CommentAgentRunStore {
  readonly readDocument: (documentId: string) => readonly CommentAgentRunRecord[];
  /** 所有文档里还没了结的。 */
  readonly readOpen: () => readonly CommentAgentRunRecord[];
  /** 同一条讨论原来的记录被替换；几条一起写入或一起不写。 */
  readonly save: (records: readonly CommentAgentRunRecord[]) => void;
  readonly settle: (record: CommentAgentRunRecord, outcome: CommentAgentRunOutcome) => void;
  readonly remove: (record: CommentAgentRunRecord) => void;
}
