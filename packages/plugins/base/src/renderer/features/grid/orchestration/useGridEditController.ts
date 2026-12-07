import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { shallowRef, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  applyEditWriteReceipt,
  beginCellEdit,
  prepareEditCommit,
  updateEditDraft,
  type GridEditSession,
} from '../functions/cellEditors';

export interface GridEditControllerOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly registry: Ref<GridCellEditorRegistry>;
  readonly getRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly applyConfirmedWrite: (
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ) => void;
}

/**
 * 编排单元格就地编辑的进入、草稿更新、提交写回与取消。
 * 编辑状态按稳定 rowId + columnId 持有在组件外层，行 DOM 因滚动被虚拟化回收时草稿不会丢失。
 */
export function useGridEditController(options: GridEditControllerOptions) {
  const session = shallowRef<GridEditSession | null>(null);
  let sessionGeneration = 0;

  function startEdit(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
    readonly initialText?: string;
  }): boolean {
    const row = options.getRow(params.rowIndex);
    if (!row) return false;

    const next = beginCellEdit({
      rowId: row.rowId,
      columnId: params.column.id,
      columnType: params.column.type,
      rowIndex: params.rowIndex,
      currentValue: row.cells[params.column.id],
      expectedVersion: row.version,
      readonly: params.column.readonly,
      initialText: params.initialText,
      registry: options.registry.value,
    });
    if (!next) return false;

    sessionGeneration += 1;
    session.value = next;
    return true;
  }

  function setDraft(nextDraft: string): void {
    const current = session.value;
    if (!current || current.submitting) return;
    session.value = updateEditDraft(current, nextDraft);
  }

  function cancelEdit(): void {
    if (!session.value) return;
    sessionGeneration += 1;
    session.value = null;
  }

  async function commitEdit(): Promise<boolean> {
    const current = session.value;
    if (!current) return true;
    if (current.submitting) return false;

    const prepared = prepareEditCommit(current, options.registry.value);
    if (prepared.kind === 'invalid') {
      session.value = prepared.session;
      return false;
    }
    if (prepared.kind === 'unchanged') {
      sessionGeneration += 1;
      session.value = null;
      return true;
    }

    const myGeneration = sessionGeneration;
    session.value = prepared.session;

    const receipt = await options.source.value.writeCell({
      containerId: options.containerId.value,
      rowId: current.rowId,
      columnId: current.columnId,
      expectedVersion: current.expectedVersion,
      value: prepared.value,
    });

    if (myGeneration !== sessionGeneration) {
      return false;
    }

    const outcome = applyEditWriteReceipt(prepared.session, receipt);
    if (outcome.done) {
      options.applyConfirmedWrite(
        current.rowId,
        current.columnId,
        prepared.value,
        outcome.version
      );
      sessionGeneration += 1;
      session.value = null;
      return true;
    }

    session.value = outcome.session;
    return false;
  }

  function isEditingCell(rowId: string | null, columnId: string): boolean {
    const current = session.value;
    if (!current || rowId === null) return false;
    return current.rowId === rowId && current.columnId === columnId;
  }

  return {
    session,
    startEdit,
    setDraft,
    cancelEdit,
    commitEdit,
    isEditingCell,
  };
}
