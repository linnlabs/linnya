import type { JsonValue } from '@app/schemas';
import { readRelationTables } from '../../rowWindowTransport';
import {
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type {
  BaseGridRelationTargetTable,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import type { GridEditSession } from './cellEditors';
import { buildRelationJsonValue, parseRelationValue } from './cellValueParsing';
import { cloneUndoJsonValue, type TableUndoStep } from './tableUndoStack';
import { formatGridWriteFailure } from './writeFailures';

export interface CreateLinkedRowRequestPayload {
  readonly targetTableId: string;
  readonly title: string;
}

export interface ExecuteCreateLinkedRowInput {
  readonly table: BaseGridTableSource;
  readonly session: GridEditSession;
  readonly targetTableId: string;
  readonly title: string;
  readonly translate: GridTranslateFn;
  readonly applyConfirmedWrite: (
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ) => void;
  readonly recordUndoStep: (step: TableUndoStep) => void;
  readonly refreshAfterWrite?: () => void;
}

export type ExecuteCreateLinkedRowResult =
  | { readonly ok: true; readonly targetRowId: string; readonly version: number }
  | { readonly ok: false; readonly message: string };

/**
 * 读这一列能关联的表：列头菜单“关联到”和关系格编辑器“新建一行”共用。
 * 后端只列没删的表，目标表已删除时得到空列表（菜单写“目标已删除”，编辑器不给新建）；
 * 读失败照实报错，不退回列定义——退回会把表 ID 当表名，也会把出错当成“没有表”。
 * 开发页和单测由调用方注入 listRelationTargetTables，不靠吞掉 IPC 错误来回退。
 * 不给列 ID 时列本项目全部的表，编辑列把别的列改成关联时从中选目标。
 */
export function listRelationTargetTables(
  table: BaseGridTableSource,
  columnId?: string
): Promise<readonly BaseGridRelationTargetTable[]> {
  return table.listRelationTargetTables
    ? table.listRelationTargetTables(table.containerId, columnId)
    : readRelationTables(table.containerId, columnId);
}

/**
 * 在关系格编辑会话中调用 createLinkedRow 在合法目标表新建并关联一行，
 * 将本次关联变动压入表内撤销栈（撤销仅解除当前格关联，不删除目标行，并附提示文案）。
 */
export async function executeCreateLinkedRow(
  input: ExecuteCreateLinkedRowInput
): Promise<ExecuteCreateLinkedRowResult> {
  const { table, session, targetTableId, translate } = input;
  const createLinkedRow = table.source.operations?.createLinkedRow;
  if (!createLinkedRow) {
    return {
      ok: false,
      message: formatGridMessage(translate, 'base.grid.relation.createLinkedRowUnavailable'),
    };
  }
  const trimmedTitle = input.title.trim();
  if (!trimmedTitle) {
    return {
      ok: false,
      message: formatGridMessage(translate, 'base.grid.relation.empty'),
    };
  }

  const beforeValue = cloneUndoJsonValue(session.initialValue);
  const initialTargets = parseRelationValue(session.initialValue)?.targets ?? [];
  const draftTargets = parseRelationValue(session.draftValue)?.targets ?? [];

  const receipt = await createLinkedRow({
    containerId: table.containerId,
    rowId: session.rowId,
    columnId: session.columnId,
    expectedVersion: session.expectedVersion,
    expectedValue: session.initialValue,
    targetTableId,
    title: trimmedTitle,
  });

  if (!receipt.ok) {
    return {
      ok: false,
      message: formatGridWriteFailure(translate, receipt),
    };
  }

  const createdTarget = { kind: 'record' as const, id: receipt.result.targetRowId };
  const persistedTargets = [...initialTargets, createdTarget];
  const persistedValue = buildRelationJsonValue(persistedTargets);

  const hasCreatedInDraft = draftTargets.some(
    t => t.kind === 'record' && t.id === createdTarget.id
  );
  const mergedTargets = hasCreatedInDraft ? draftTargets : [...draftTargets, createdTarget];
  const mergedValue = buildRelationJsonValue(mergedTargets);

  let finalValue = persistedValue;
  let finalVersion = receipt.result.version;
  if (JSON.stringify(mergedValue) !== JSON.stringify(persistedValue)) {
    const extra = await table.source.writeCell({
      containerId: table.containerId,
      rowId: session.rowId,
      columnId: session.columnId,
      expectedVersion: receipt.result.version,
      value: mergedValue,
      expectedValue: persistedValue,
    });
    if (extra.ok) {
      finalValue = mergedValue;
      finalVersion = extra.result.version;
    }
  }

  input.applyConfirmedWrite(session.rowId, session.columnId, finalValue, finalVersion);
  input.recordUndoStep({
    kind: 'cellWrites',
    cells: [
      {
        rowId: session.rowId,
        columnId: session.columnId,
        beforeValue,
        afterValue: cloneUndoJsonValue(finalValue),
        baseVersion: receipt.result.version - 1,
        version: finalVersion,
      },
    ],
    undoNoticeKey: 'base.grid.relation.undoUnlinkedOnly',
  });
  input.refreshAfterWrite?.();

  return {
    ok: true,
    targetRowId: receipt.result.targetRowId,
    version: finalVersion,
  };
}
