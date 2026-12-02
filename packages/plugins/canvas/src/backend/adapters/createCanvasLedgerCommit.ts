import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import { CANVAS_DOCUMENT_TYPE } from '../../shared';
import type { CanvasHistoryCommitInput } from '../features/canvasCommit';

/**
 * 与画布内容同一事务登记进 Host 的行动账本：项目概览的“最近修改”和按运行查改动才说得出是谁改了这张画布。
 * 执行者与项目由 Host 按入口绑定（命令是运行，界面请求是用户），账本写不进去时整批回滚；
 * 撤回与审阅仍按画布自己的改动组，账本只记身份与计数。没有实际改动（撤销栈空、整批被跳过）时不登记。
 *
 * `authorRunId` 只在用户批准某次运行留下的待确认批次时给，取自批次里存的发起运行。
 * 入口没有登记口（独立命令模式、测试直接调用）时返回空，提交照常进行。
 */
export function createCanvasLedgerCommit(
  record: BackendPluginDocumentChangeRecorder | undefined,
  authorRunId?: string
): ((history: CanvasHistoryCommitInput) => void) | undefined {
  if (!record) return undefined;
  return history => {
    if (!history.plan.changes.length) return;
    record({
      documentId: history.context.documentId,
      documentType: CANVAS_DOCUMENT_TYPE,
      action: 'update',
      beforeRef: String(history.before.sequence),
      afterRef: String(history.plan.state.sequence),
      summary: { elements: new Set(history.plan.changes.map(change => change.id)).size },
      ...(authorRunId ? { authorRunId } : {}),
    });
  };
}
