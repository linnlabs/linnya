import type { DataEntryResult } from '@app/schemas';
import type { BackendPluginCliContribution } from '@plugin/backend/pluginCli';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import { baseDatabase } from '../../../backend/adapters/baseHost';
import { BaseTableUnavailable } from '../../../backend/features/baseDocument/content';
import { commitIngestBatch, getIngestBatchReceipt, previewIngestBatch } from '../../../backend/features/ingest';
import { InputFailure } from '../../../backend/features/recordWrites/inputFailure';
import type { BaseRowsFor } from '../../../backend/features/rowWindow/runtime';
import { TaskFailure } from '../../../backend/features/tasks/functions/resolveTaskBindings';
import type { BaseIngestBatchReceipt, BaseIngestPreviewResult } from '../../../shared/definitions/ingest';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';

function counts(result: BaseIngestBatchReceipt | BaseIngestPreviewResult) {
  const rule = 'provenance' in result ? result.provenance : result;
  return {
    ruleName: rule.ruleName,
    sourceId: rule.sourceId,
    ...(rule.sourceLabel && { sourceLabel: rule.sourceLabel }),
    createdCount: result.createdCount,
    changedCount: result.changedCount,
    unchangedCount: result.unchangedCount,
  };
}

function confirmed(receipt: BaseIngestBatchReceipt, replayed: boolean, targetName?: string): DataEntryResult {
  return { status: 'committed', ...counts(receipt), targetName, committedAt: receipt.committedAt, replayed };
}

/** 独立批次不需要对话附件。与会话内提交共用规则、预检、写入事务及回执。 */
export function createBatchReceiver(rowsFor: BaseRowsFor): NonNullable<BackendPluginCliContribution['receiveBatch']> {
  return (request, context) => {
    const { projectId, scheduled, signal } = context;
    const { targetId: table, ruleId, batchId } = request;
    assertPluginRuntimeEnabled({ pluginId: basePluginMeta.id, pluginName: basePluginMeta.name, action: '接收数据' });
    const db = baseDatabase(context.hostContext);
    // 先由接收方核对表归属；只有取得本项目的回执才读显示名称。
    const targetName = () => readWorkspaceDocumentIdentity(db, table)?.name;
    try {
      if (request.action === 'receipt') {
        return confirmed(getIngestBatchReceipt(db, projectId, table, ruleId, batchId), true, targetName());
      }
      const runtime = rowsFor(db, projectId);
      if (request.action === 'preview') {
        const preview = previewIngestBatch(runtime, table, ruleId, request.rows, {});
        const { canCommit, issues: [first], issuesTotal, blockedReason } = preview;
        // 草稿要先预览再启用。先说数据问题，否则“尚未启用”会盖住真正要改的地方。
        const message = first ? `第 ${first.row} 项：${first.reason}` : blockedReason;
        return { status: 'preview', ...counts(preview), binding: preview.binding, targetName: targetName(), canCommit, issuesTotal, ...(message && { message }) };
      }
      const res = commitIngestBatch(runtime, table, ruleId, batchId, request.rows, { scheduled, expectedBinding: request.expectedBinding }, signal);
      return res.ok ? confirmed(res.result, res.result.replayed, targetName())
        : { status: 'rejected', code: res.code, message: res.message };
    } catch (error) {
      if (error instanceof InputFailure && error.code === 'batch_not_found') return { status: 'unconfirmed' };
      if (error instanceof InputFailure || error instanceof TaskFailure || error instanceof BaseTableUnavailable) {
        return { status: 'rejected', code: error.code, message: error.message };
      }
      throw error;
    }
  };
}
