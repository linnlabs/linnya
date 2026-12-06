import type { ConversationCleanupExecutionStatus } from './conversationCleanupUseCase';
import type {
  ConversationDirectoryCleanupJob,
  ConversationWorkDirectoryConversationId,
} from '../../../../../domains/conversation-files';

export type ConversationLifecycleOperation =
  | 'conversation_admission'
  | 'directory_cleanup_job';

export interface ConversationLifecycleGateScope {
  readonly conversationId: ConversationWorkDirectoryConversationId;
  readonly operation: ConversationLifecycleOperation;
}

export interface ConversationCleanupExecution {
  readonly job: ConversationDirectoryCleanupJob;
  readonly completion: Promise<ConversationCleanupExecutionStatus>;
}

export interface ConversationLifecycleGate {
  /** 在准入锁内登记，只把执行句柄交回；耗时收尾在锁外等待。 */
  joinCleanup(job: ConversationDirectoryCleanupJob, run: () => Promise<ConversationCleanupExecutionStatus>): ConversationCleanupExecution;
  runExclusive<T>(input: {
    readonly scope: ConversationLifecycleGateScope;
    readonly run: () => Promise<T> | T;
  }): Promise<T>;
}
