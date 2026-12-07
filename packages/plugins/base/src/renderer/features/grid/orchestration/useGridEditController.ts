import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { shallowRef, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  applyEditWriteReceipt,
  attachEditConflict,
  beginCellEdit,
  extractConflictLatestSync,
  prepareConflictUseMine,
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
  readonly refreshAfterMissingRow?: () => void;
}

/**
 * 编排单元格就地编辑的进入、草稿更新、提交写回、取消与版本冲突处理。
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

  async function readLatestCellState(
    rowId: string,
    columnId: string
  ): Promise<{ readonly latestValue: JsonValue; readonly latestVersion: number; readonly rowMissing: boolean }> {
    // 使用容器级无筛选查询重读，确保即使对方改动让该行离开当前筛选，仍能取回真实最新值与版本。
    const baseQuery = { containerId: options.containerId.value, sorts: [] as const };
    const located = await options.source.value.locate(baseQuery, rowId);
    if (located === null) {
      return { latestValue: null, latestVersion: 0, rowMissing: true };
    }
    const page = await options.source.value.readWindow({
      ...baseQuery,
      columnIds: [columnId],
      window: { kind: 'range', start: located, limit: 1 },
    });
    const row = page.rows[0];
    if (!row || row.rowId !== rowId) {
      return { latestValue: null, latestVersion: 0, rowMissing: true };
    }
    return {
      latestValue: row.cells[columnId] ?? null,
      latestVersion: row.version,
      rowMissing: false,
    };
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
      // 若此前刚把基准版本推进到远端最新值且草稿与之相同，顺手同步缓存后结束编辑。
      options.applyConfirmedWrite(
        current.rowId,
        current.columnId,
        current.initialValue,
        current.expectedVersion
      );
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

    if (!receipt.ok && receipt.code === 'version_conflict') {
      const latest = await readLatestCellState(current.rowId, current.columnId);
      if (myGeneration !== sessionGeneration) {
        return false;
      }
      session.value = attachEditConflict(outcome.session, latest, options.registry.value);
      return false;
    }

    session.value = outcome.session;
    return false;
  }

  async function resolveConflictUseMine(): Promise<boolean> {
    const current = session.value;
    if (!current || current.submitting) return false;
    const promoted = prepareConflictUseMine(current);
    if (!promoted) return false;
    session.value = promoted;
    return commitEdit();
  }

  function resolveConflictUseLatest(): boolean {
    const current = session.value;
    if (!current || current.submitting) return false;
    const sync = extractConflictLatestSync(current);
    if (!sync) return false;

    sessionGeneration += 1;
    session.value = null;
    if (sync.rowMissing) {
      options.refreshAfterMissingRow?.();
    } else {
      options.applyConfirmedWrite(sync.rowId, sync.columnId, sync.value, sync.version);
    }
    return true;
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
    resolveConflictUseMine,
    resolveConflictUseLatest,
    isEditingCell,
  };
}
