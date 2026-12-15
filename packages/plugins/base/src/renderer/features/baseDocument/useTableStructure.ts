import { computed, ref, shallowRef, watch } from 'vue';
import { errorToString } from '@linnya/foundation';
import {
  recordTableUndoStep,
  submitNewColumns,
  type BaseGridAddColumnRequest,
  type BaseGridNewColumnPlacement,
  type BaseGridNewColumnSubmitPayload,
  type BaseGridTableSource,
  type GridTranslateFn,
} from '../grid';
import type { BaseCommandReceipt } from '../../../shared/definitions/view';
import type { BaseColumnTypeId } from '../../../shared/definitions/columnTypes';
import { appendTableRow, readRelationTables } from '../rowWindowTransport';

export function useTableStructure(
  current: () => BaseGridTableSource,
  translate: GridTranslateFn,
  onColumnCreated?: (columnId: string) => void
) {
  const open = ref(false),
    busy = ref(false),
    error = ref('');
  const type = ref<BaseColumnTypeId>('text');
  const tables = ref<readonly { id: string; name: string }[]>([]);
  const anchorEl = shallowRef<HTMLElement | null>(null);
  const placement = shallowRef<BaseGridNewColumnPlacement | null>(null);
  const openedFromHeader = shallowRef(false);

  const insertIndicator = computed(() =>
    open.value && placement.value
      ? { columnId: placement.value.anchorColumnId, side: placement.value.side }
      : null
  );
  const addColumnActive = computed(() => open.value && !placement.value && openedFromHeader.value);

  function close() {
    open.value = false;
    anchorEl.value = null;
    placement.value = null;
    openedFromHeader.value = false;
  }

  function start(request?: BaseGridAddColumnRequest) {
    const nextAnchor = request?.anchorEl ?? null;
    const nextPlacement = request?.placement ?? null;
    if (
      open.value &&
      anchorEl.value === nextAnchor &&
      placement.value?.anchorColumnId === nextPlacement?.anchorColumnId &&
      placement.value?.side === nextPlacement?.side
    ) {
      close();
      return;
    }
    type.value = 'text';
    error.value = '';
    similarName.value = undefined;
    anchorEl.value = nextAnchor;
    placement.value = nextPlacement;
    openedFromHeader.value = Boolean(request?.fromHeader);
    open.value = true;
  }
  watch(type, async (kind, _, onCleanup) => {
    if (kind !== 'relation') return;
    let active = true;
    onCleanup(() => {
      active = false;
    });
    try {
      // “不限目标”由选择器自己补在末尾，这里只给本项目的表。
      const list = await readRelationTables(current().containerId);
      if (active) tables.value = list;
    } catch (e) {
      if (active) error.value = errorToString(e);
    }
  });
  const similarName = ref<string>();
  async function submit<T>(
    operation: () => Promise<BaseCommandReceipt<T> | undefined>,
    name?: string
  ): Promise<T | undefined> {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      const result = await operation();
      if (!result?.ok) {
        similarName.value = result?.code === 'similar_name' ? name : undefined;
        throw new Error(result?.message ?? '当前表无法写入。');
      }
      close();
      return result.result;
    } catch (e) {
      error.value = errorToString(e);
      return;
    } finally {
      busy.value = false;
    }
  }
  function addRow() {
    const { containerId } = current();
    return submit(async () => {
      const receipt = await appendTableRow(containerId);
      if (receipt.ok)
        recordTableUndoStep(containerId, {
          kind: 'addRows',
          rows: [{ ...receipt.result, baseVersion: 0 }],
        });
      return receipt;
    });
  }
  async function addColumn(payload: BaseGridNewColumnSubmitPayload) {
    const { source, containerId } = current();
    const layout = source.layoutTarget;
    const ops = source.columnOperations;
    const activePlacement =
      payload.placement ??
      (placement.value
        ? { anchorColumnId: placement.value.anchorColumnId, side: placement.value.side }
        : undefined);
    const created = await submit(async () => {
      if (!layout || !ops) return undefined;
      const result = await submitNewColumns(
        ops,
        translate,
        { containerId, ...layout },
        { ...payload, ...(activePlacement ? { placement: activePlacement } : {}) }
      );
      return result.ok ? { ok: true as const, result: result.columns } : result;
    }, payload.name);
    const first = created?.[0];
    if (!created || !first) return;
    // 一起建的几列各记一步，撤销时从最后建的一列开始逐列移除。
    for (const column of created) {
      recordTableUndoStep(containerId, {
        kind: 'columnCreate',
        columnId: column.columnId,
        columnLabel: column.name,
      });
    }
    onColumnCreated?.(first.columnId);
  }
  function clearError() {
    error.value = '';
  }
  return {
    open,
    busy,
    error,
    clearError,
    type,
    tables,
    anchorEl,
    placement,
    insertIndicator,
    addColumnActive,
    start,
    close,
    addColumn,
    addRow,
    similarName,
  };
}
