import type { JsonValue } from '@app/schemas';
import { readRelationTables } from '../../rowWindowTransport';
import {
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type {
  BaseGridColumn,
  BaseGridRelationTargetTable,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import type { GridEditSession } from './cellEditors';
import { buildRelationJsonValue, parseRelationValue } from './cellValueParsing';
import { cloneUndoJsonValue, type TableUndoStep } from './tableUndoStack';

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
 * 解析当前关系列可新建目标记录的合法目标表列表：
 * - 优先使用调用方注入的 listRelationTargetTables；
 * - 否则直接调用正式行窗口传输层 readRelationTables(containerId, columnId)；
 * - 无 Host IPC（如开发页或单测）时按列定义上的 targetTableId 回退。
 */
export async function resolveRelationTargetTables(
  table: BaseGridTableSource,
  columnId: string,
  column?: BaseGridColumn
): Promise<readonly BaseGridRelationTargetTable[]> {
  if (table.listRelationTargetTables) {
    return table.listRelationTargetTables(table.containerId, columnId);
  }
  try {
    const tables = await readRelationTables(table.containerId, columnId);
    return tables;
  } catch {
    // 非宿主环境（单测或独立开发页）未挂载 IPC 时回退到列定义。
  }
  if (column?.targetTableId) {
    return [{ id: column.targetTableId, name: column.targetTableId }];
  }
  return [];
}

/**
 * 列头菜单“关联到”用：读这一列能关联的表。与上面不同，读失败照实报错，
 * 不退回列定义——菜单要据此区分“表已删除”，读不到时不能当成没有表。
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
    targetTableId,
    title: trimmedTitle,
  });

  if (!receipt.ok) {
    return {
      ok: false,
      message: resolveGridText(translate, receipt.message),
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
        baseVersion: session.expectedVersion,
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
