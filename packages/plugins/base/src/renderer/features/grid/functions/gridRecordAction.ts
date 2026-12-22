import type { JsonValue } from '@app/schemas';
import type { BaseGridOperations } from '@plugin/base/shared';
import { createTableRow } from '../orchestration/createTableRow';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { GridRecordActionId } from '../definitions/gridTypes';
import { recordTableUndoStep } from '../orchestration/useTableUndoHistory';
import { formatGridWriteFailure } from './writeFailures';

export type ExecuteRecordRowActionResult =
  | { readonly ok: true; readonly createdRowId: string | null }
  | { readonly ok: false; readonly message: string };

/**
 * 供看板、画廊与记录详情共享的单条记录结构动作执行器（复制、在下方新建、移入回收站）。
 * 成功后统一写入该表的内存撤销栈，移入回收站会自动触发宿主撤销提示。
 */
export async function executeRecordRowAction(input: {
  readonly table: BaseGridTableSource;
  readonly columns: readonly BaseGridColumn[];
  readonly containerId: string;
  readonly operations: BaseGridOperations | undefined;
  readonly record: { readonly rowId: string; readonly version: number };
  readonly action: GridRecordActionId;
  readonly insertCells?: Readonly<Record<string, JsonValue>>;
  readonly openRowDetail?: (rowId: string) => void;
  readonly isActive?: () => boolean;
  readonly translate?: GridTranslateFn;
}): Promise<ExecuteRecordRowActionResult> {
  const translate = input.translate ?? defaultGridMessageTranslate;
  const ops = input.operations;
  const unavailableKey =
    input.action === 'duplicate'
      ? 'base.grid.row.duplicateUnavailable'
      : input.action === 'insertBelow'
        ? 'base.grid.row.insertUnavailable'
        : 'base.grid.row.deleteUnavailable';
  if (!ops) {
    return {
      ok: false,
      message: formatGridMessage(translate, unavailableKey),
    };
  }

  try {
    if (input.action === 'duplicate') {
      if (!ops.duplicateRow) {
        return {
          ok: false,
          message: formatGridMessage(translate, unavailableKey),
        };
      }
      const receipt = await ops.duplicateRow({
        containerId: input.containerId,
        rowId: input.record.rowId,
        expectedVersion: input.record.version,
      });
      if (!receipt.ok) {
        return { ok: false, message: formatGridWriteFailure(translate, receipt) };
      }
      recordTableUndoStep(input.containerId, {
        kind: 'addRows',
        rows: [{ rowId: receipt.result.rowId, baseVersion: 0, version: receipt.result.version }],
      });
      return { ok: true, createdRowId: receipt.result.rowId };
    }

    if (input.action === 'insertBelow') {
      if (!ops.addRow) {
        return {
          ok: false,
          message: formatGridMessage(translate, unavailableKey),
        };
      }
      const table = input.table;
      const receipt = await createTableRow({
        source: table.source,
        containerId: table.containerId,
        filter: table.filter,
        sorts: table.sorts,
        asOf: table.asOf,
        groupDateUnit: table.groupDateUnit,
        columns: input.columns,
        hiddenColumns: table.hiddenColumns,
        afterRowId: input.record.rowId,
        cells: input.insertCells,
        translate,
        openRowDetail: input.openRowDetail,
        isActive: input.isActive,
      });
      if (!receipt.ok) {
        return { ok: false, message: formatGridWriteFailure(translate, receipt) };
      }
      return { ok: true, createdRowId: receipt.result.rowId };
    }

    if (!ops.deleteRow) {
      return {
        ok: false,
        message: formatGridMessage(translate, unavailableKey),
      };
    }
    const receipt = await ops.deleteRow({
      containerId: input.containerId,
      rowId: input.record.rowId,
      expectedVersion: input.record.version,
    });
    if (!receipt.ok) {
      return { ok: false, message: formatGridWriteFailure(translate, receipt) };
    }
    recordTableUndoStep(input.containerId, {
      kind: 'deleteRows',
      rows: [
        {
          rowId: input.record.rowId,
          baseVersion: input.record.version,
          version: receipt.result.version,
        },
      ],
    });
    return { ok: true, createdRowId: null };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, unavailableKey),
    };
  }
}
