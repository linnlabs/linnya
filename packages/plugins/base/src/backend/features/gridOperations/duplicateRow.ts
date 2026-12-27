import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import type { SemanticRecordCellWrite } from '@plugin/backend/semanticRecords';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { BaseGridRowTarget, BaseRowEditReceipt } from '../../../shared/definitions/rowWindow';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { taskBindings } from '../tasks/functions/resolveTaskBindings';
import { claimableTodoOption, registrationOption } from '../tasks/functions/taskRules';
import { agentLockedColumns } from '../../../shared/features/agentAccess/columnAccess';
import { findSourceLockedColumns } from '../ingest/locks';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { InputFailure } from '../recordWrites/prepareChange';
import { positionForDuplicate } from './rowPlacement';

export function duplicateRow(
  runtime: ReturnType<BaseRowsFor>,
  { containerId, rowId, expectedVersion }: BaseGridRowTarget,
  /** Agent 复制时传入：不允许它编辑的列不带过去，任务状态按 Agent 登记的规则落位。 */
  agent?: { readonly conversationId?: string }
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
        return { ok: false, code: 'record_unavailable', message: '原记录已不在本表中。' };
      if (original.revision !== expectedVersion)
        return { ok: false, code: 'revision_conflict', message: '原记录已更改，请刷新后重新复制。' };
      const tasks = taskBindings(layout);
      const tag = records.readOwnedTagId(containerId);
      const fields = tag ? createSemanticFieldPort(db, projectId, tag).list() : [];
      const generated = new Set(fields.filter(field => field.generated).map(field => field.id));
      // 复制等于替这些列写值；不允许 Agent 编辑的列与自动录入锁定的列在副本里留空。
      const locked = new Set([
        ...(agent ? agentLockedColumns(layout).map(l => l.column.columnId) : []),
        ...findSourceLockedColumns(db, containerId).keys(),
      ]);
      const cells: Record<string, SemanticRecordCellWrite> = {};
      for (const col of layout.columns) {
        const id = col.columnId;
        // 复制行与新增行一样，由 Host 在同一次写入分配新的编号。
        // 新任务尚未审核，原记录的验收结论不随记录复制。
        if (generated.has(id) || col.unique || col.taskRole === 'acceptance') continue;
        if (id === tasks?.status.columnId) {
          cells[id] = { value: agent ? registrationOption(tasks) : claimableTodoOption(tasks) };
          continue;
        }
        if (locked.has(id)) continue;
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
        : { ok: false, code: created.kind, message: '未能复制此记录。' };
    })();
  } catch (error) {
    if (error instanceof InputFailure || error instanceof TaskFailure)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}
