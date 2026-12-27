import { createConversationDeliveryStore, type ConversationDeliveryStore } from '../conversation-delivery';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import type { execution } from '@linnlabs/linnkit/runtime-kernel';
import { graph } from '@linnlabs/linnkit/runtime-kernel';
import { SQLiteEventStore } from '../event-store';
import { SqliteCheckpointer } from '../checkpointer';
import { SQLiteRunRegistryStore } from '../run-registry';
import { SqliteRunDescriptorStore } from '../run-descriptors';
import { commitInboxNotification } from '../inbox/notifications';
import { notifyRunStepChanged } from '../run-activity-signal';
import { createClaimRevocationNoticeStore, type ClaimRevocationNoticeStore } from '../claim-revocation-notices';

export type CheckpointWriter = NonNullable<
  execution.EventBusEventPersistenceOptions['checkpointWriter']
>;

/** 同一连接的 owner adapter；不把 SQLite 事务或数据库句柄传入 Graph。 */
export class SqliteExecutionCommit {
  private readonly events: SQLiteEventStore;
  private readonly checkpoints: SqliteCheckpointer;
  private readonly runs: SQLiteRunRegistryStore;
  private readonly descriptors: SqliteRunDescriptorStore;
  private readonly deliveries: ConversationDeliveryStore;
  private readonly claimRevocationNotices: ClaimRevocationNoticeStore;

  constructor(private readonly db: Database.Database, private readonly inboxChanged?: (projectId: string) => void) {
    this.events = new SQLiteEventStore(db);
    this.checkpoints = new SqliteCheckpointer(db);
    this.runs = new SQLiteRunRegistryStore(db);
    this.descriptors = new SqliteRunDescriptorStore(db);
    this.deliveries = createConversationDeliveryStore(db);
    this.claimRevocationNotices = createClaimRevocationNoticeStore(db);
  }

  forExecution(runId: string, executionId: string): CheckpointWriter {
    return async ({ checkpointKey, checkpoint, events }) => {
      // 一个断点可以一起送达多条项目来件。只在提交成功后刷新一次，避免读到未提交的状态。
      let inboxProject: string | undefined;
      const conversationId = createWorkspaceWriteTransaction(this.db, () => {
        if (checkpointKey !== runId)
          throw new Error('Execution checkpoint key differs from run identity');
        const run = this.runs.requireCheckpointExecutionOwner(runId, executionId);
        if (run.status === 'cancelled') {
          const previous = this.checkpoints.loadInTransaction(checkpointKey);
          // Supervisor 先撤销动作权限，Graph 随后收尾。取消时队列中可能已有一个 ready/executing
          // 提交：原 activation 可沿现存 revision 链排空到 yielded，但不能覆盖终止边界或复活断点。
          // 这里只允许事实/位置落盘；工具效果仍必须通过 requireExecutionOwner，取消后始终拒绝。
          // 并行组可能同时有多个在途调用；收口到 yielded 时它们必须全部已结算。
          if (!previous || previous.executionStatus === 'yielded'
            || checkpoint.revision !== (previous.revision ?? 0) + 1
            || (checkpoint.executionStatus === 'yielded'
              && ((checkpoint.local?.pendingToolCalls?.length ?? 0) !== 0
                || (checkpoint.local?.executingToolCallIds?.length ?? 0) !== 0))) {
            throw new Error(`[SqliteExecutionCommit] execution ${executionId} no longer owns run ${runId}: invalid cancellation settlement boundary`);
          }
        }
        const session = { runId, conversationId: run.conversationId, startedAt: run.startedAt };
        for (const persisted of events) {
          this.events.appendEventInTransaction(session, persisted.event, {
            eventStoreId: graph.requireEventStoreId(persisted.eventStoreId),
          });
          this.claimRevocationNotices.markDeliveredInTransaction(persisted.event);
          inboxProject = commitInboxNotification(this.db, persisted.event) ?? inboxProject;
          this.deliveries.markDeliveredInTransaction(persisted.event);
        }
        this.checkpoints.saveInTransaction(checkpointKey, checkpoint);
        this.descriptors.markCheckpointCommittedInTransaction(runId);
        return run.conversationId;
      })();
      if (inboxProject) this.inboxChanged?.(inboxProject);
      // 提交之后才通知：读取方据此重读“正在执行哪个工具”，不能读到未提交的位置。
      notifyRunStepChanged(this.db, conversationId);
    };
  }
}
