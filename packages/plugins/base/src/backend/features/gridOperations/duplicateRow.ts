import type { SemanticRecordCellWrite } from '@plugin/backend/semanticRecords';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { BaseGridRowTarget, BaseRowEditReceipt } from '../../../shared/definitions/rowWindow';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { taskBindings } from '../tasks/bindings';
import { optionFor } from '../tasks/functions/taskRules';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { InputFailure } from '../recordWrites/prepareChange';
import { positionForDuplicate } from './rowPlacement';

export function duplicateRow(
  runtime: ReturnType<BaseRowsFor>,
  { containerId, rowId, expectedVersion }: BaseGridRowTarget
): BaseRowEditReceipt {
  const {
    db,
    projectId,
    access: { records },
  } = runtime;
  try {
    return createWorkspaceWriteTransaction(db, (): BaseRowEditReceipt => {
      const layout = runtime.layoutFor(containerId);
      const original = records.read(rowId);
      if (!original || original.containerId !== containerId || original.inTrash)
        return { ok: false, code: 'record_unavailable', message: '源行已不在这张表。' };
      if (original.revision !== expectedVersion)
        return { ok: false, code: 'revision_conflict', message: '源行已更新，请刷新后再复制。' };
      const tasks = taskBindings(db, projectId, containerId, layout);
      const cells: Record<string, SemanticRecordCellWrite> = {};
      for (const col of layout.columns) {
        const id = col.columnId;
        if (id === tasks?.status.columnId) {
          cells[id] = { value: optionFor(tasks, 'todo') };
          continue;
        }
        const value = original.values[id];
        if (value === undefined) continue;
        // 复制已有生成结果时保留模型与依据摘要。普通格子的来源由宿主记为本次复制者。
        const source = col.generation && records.readCellSource(rowId, id);
        if (source?.kind === 'generation') {
          const { kind, batchId, modelId, inputRevision, settingsRevision } = source;
          cells[id] = { value, source: { kind, batchId, modelId, inputRevision, settingsRevision } };
        } else cells[id] = { value };
      }
      const positionKey = positionForDuplicate(records, containerId, rowId);
      const created = records.write({
        kind: 'create',
        containerId,
        expectedRevision: 0,
        positionKey,
        cells,
      });
      return created.kind === 'written'
        ? { ok: true, result: { rowId: created.receipt.id, version: created.receipt.revision } }
        : { ok: false, code: created.kind, message: `复制行失败（${created.kind}）。` };
    })();
  } catch (error) {
    if (error instanceof InputFailure || error instanceof TaskFailure)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}
