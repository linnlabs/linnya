import type { DocumentCommentAuthor } from '@app/schemas';
import type { ProjectAgentEntry } from '@linnya/plugin-host-contract/backend/projectReadRuntime';
import type { DocumentCommentOperations } from 'src/domains/comments';
import type { HistoryService } from 'src/features/conversation/history/history.service';
import type { ConversationActivityPorts } from '../../conversation-activity';
import type { ConversationControlFlowPort } from '../../conversation-control';
import type { CommentAgentRunStore } from './commentAgentRunStore';

/** 交出去时要用到的文档身份。 */
export interface CommentedDocument {
  readonly projectId: string;
  /** 给人看的名字，用在对话标题里。 */
  readonly name: string;
  /** Agent 用的定位，`workspace:/…`。 */
  readonly path: string;
  /** 把评论挂着的部分写成 Agent 在这种文档里认得的编号。 */
  readonly describePart: (part: string) => string;
}

export interface CommentAgentRunPorts {
  readonly store: CommentAgentRunStore;
  /** 文档不在、在回收站或不属于任何项目时返回 null。 */
  readonly readDocument: (documentId: string) => CommentedDocument | null;
  readonly comments: Pick<DocumentCommentOperations, 'list' | 'apply'>;
  /** 与新建对话能选的 Agent 是同一份名单。 */
  readonly listAgents: (projectId: string) => readonly ProjectAgentEntry[];
  readonly agentAuthor: (agentId: string, conversationId: string) => DocumentCommentAuthor;
  /** 每次交出去取一次，名字按当时登记的 Agent。 */
  readonly createAuthorFormatter: () => (author: DocumentCommentAuthor) => string;
  readonly modelAvailable: (modelId: string) => boolean;
  readonly flow: Pick<ConversationControlFlowPort, 'start' | 'stop'>;
  readonly conversations: Pick<HistoryService,
    'getConversationMetadata' | 'materializeOriginConversation' | 'updateConversationSelectedAgent' | 'readRunFinalAnswer'>;
  readonly activity: ConversationActivityPorts;
  readonly createConversationId: () => string;
  readonly now: () => number;
  /** 告诉打开着这份文档的界面重读评论和处理状态。 */
  readonly publish: (documentId: string) => void;
  readonly logError: (message: string, error: unknown) => void;
}
