import { uniqueMessage, uniqueOccupant } from '../recordWrites/uniqueConflicts';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type {
  BaseCreateLinkedRow,
  BaseLinkedRowReceipt,
} from '../../../shared/definitions/rowWindow';
import { InputFailure, lastPositionKey, nextAppendKey } from '../recordWrites/prepareChange';
import { taskBindings } from '../tasks/functions/resolveTaskBindings';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { guardAgentChange } from '../recordWrites/agentGuard';
import { assertNoSourceColumnLocks } from '../ingest/locks';
import { claimableTodoOption } from '../tasks/functions/taskRules';
import type { SemanticRecordChange } from '@plugin/backend/semanticRecords';
import type { BaseRowsFor } from './runtime';
import { titleField } from './relationTitles';
import { acceptsRelationTable } from './relationCandidates';
import { resolveExpectedRevision } from '../gridOperations/resolveExpectedRevision';

export function createLinkedRow(
  runtime: ReturnType<BaseRowsFor>,
  request: BaseCreateLinkedRow,
  caller?: { readonly conversationId?: string }
): BaseLinkedRowReceipt {
  const { records } = runtime.access;
  const { containerId, rowId, columnId, expectedVersion, expectedValue, targetTableId, title } =
    request;
  try {
    return createWorkspaceWriteTransaction(runtime.db, (): BaseLinkedRowReceipt => {
      const layout = runtime.layoutFor(containerId);
      const column = layout.columns.find(c => c.columnId === columnId);
      const target = runtime.layoutFor(targetTableId);
      if (column?.type !== 'relation' || !acceptsRelationTable(target, column.targetTagId))
        throw new InputFailure('target_unavailable', '指定表与此关系列的目标不符。');
      const field = titleField(target.columns);
      if (!field || target.columns.find(c => c.columnId === field)?.generation)
        throw new InputFailure('invalid_definition', '目标表中无可写的标题列。');
      const row = records.read(rowId);
      if (!row || row.inTrash || row.containerId !== containerId)
        throw new InputFailure('record_unavailable', '待关联的记录已不在本表中。');
      const originBindings = taskBindings(layout);
      const targetBindings = taskBindings(target);
      const value = row.values[columnId];
      const targets =
        value && typeof value === 'object' && 'kind' in value && value.kind === 'relation'
          ? value.targets
          : [];
      const create: SemanticRecordChange = {
        kind: 'create',
        containerId: targetTableId,
        expectedRevision: 0,
        positionKey: nextAppendKey(lastPositionKey(records, targetTableId)),
        cells: { [field]: { value: title } },
      };
      assertNoSourceColumnLocks(runtime.db, targetTableId, target, create);
      const created = records.write(
        caller
          ? guardAgentChange(create, target, targetBindings, null, caller.conversationId, runtime).change
          : targetBindings
            ? // 人在界面里新建的任务行从第一个可领取的待办选项开始。
              { ...create, cells: { ...create.cells, [targetBindings.status.columnId]: { value: claimableTodoOption(targetBindings) } } }
            : create
      );
      if (created.kind === 'unique_conflict')
        throw new InputFailure(
          created.kind,
          uniqueMessage(records, target, created.fieldId, created.conflictId),
          created.fieldId,
          uniqueOccupant(records, target, created.conflictId)
        );
      if (created.kind !== 'written') throw new InputFailure(created.kind, '未能在关联表中新建记录。');
      const targetRowId = created.receipt.id;
      // 版本冲突或已有边失效须撤销刚建的目标，因此失败穿出同一写事务后再转回执。
      const link: SemanticRecordChange = {
        kind: 'set',
        id: rowId,
        expectedRevision: resolveExpectedRevision(records, rowId, expectedVersion, [
          { columnId, expectedValue },
        ]),
        cells: {
          [columnId]: {
            value: { kind: 'relation', targets: [...targets, { kind: 'record', id: targetRowId }] },
          },
        },
      };
      assertNoSourceColumnLocks(runtime.db, containerId, layout, link);
      const linked = records.write(
        caller ? guardAgentChange(link, layout, originBindings, row, caller.conversationId, runtime).change : link
      );
      if (linked.kind !== 'written')
        throw new InputFailure(
          linked.kind,
          linked.kind === 'revision_conflict'
            ? '待关联的记录已更改，请刷新后重试。'
            : '未能建立关联，关联表中未新增记录。'
        );
      return { ok: true, result: { targetRowId, version: linked.receipt.revision } };
    })();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'table_unavailable')
      return { ok: false, code: error.code, message: error.message };
    if (error instanceof InputFailure || error instanceof TaskFailure)
      return {
        ok: false,
        code: error.code,
        message: error.message,
        ...(error instanceof InputFailure && !caller && error.conflict
          ? { conflict: error.conflict }
          : {}),
      };
    throw error;
  }
}
