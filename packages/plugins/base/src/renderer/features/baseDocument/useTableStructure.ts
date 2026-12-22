import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { computed, getCurrentScope, ref, shallowRef, watch } from 'vue';
import { errorToString } from '@linnya/foundation';
import {
  createTableRow,
  formatGridWriteFailure,
  recordTableUndoStep,
  submitNewColumns,
  type BaseGridAddColumnRequest,
  type BaseGridColumn,
  type BaseGridNewColumnPlacement,
  type BaseGridNewColumnSubmitPayload,
  type BaseGridTableSource,
  type GridTranslateFn,
} from '../grid';
import type { BaseCommandReceipt } from '../../../shared/definitions/view';
import type { BaseColumnTypeId } from '../../../shared/definitions/columnTypes';
import type { BaseTaskColumnType } from '../../../shared/definitions/taskColumns';
import { countTableRows, readRelationTables } from '../rowWindowTransport';

export function useTableStructure(
  current: () => BaseGridTableSource,
  translate: GridTranslateFn,
  columns: () => readonly BaseGridColumn[],
  onColumnCreated?: (columnId: string) => void,
  onOpenRowDetail?: (rowId: string) => void
) {
  const scope = getCurrentScope();
  const open = ref(false),
    busy = ref(false),
    error = ref('');
  const type = ref<BaseColumnTypeId>('text');
  const taskType = ref<BaseTaskColumnType | null>(null);
  /** 表里已有记录；选中任务状态后才数，未数前按没有处理。 */
  const hasRecords = ref(false);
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
    taskType.value = null;
    hasRecords.value = false;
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
  // 选中任务状态时数一次整张表，不套视图筛选：被筛掉的旧记录同样会是空状态。
  watch(taskType, async (kind, _, onCleanup) => {
    if (kind !== 'task_status') return;
    let active = true;
    onCleanup(() => {
      active = false;
    });
    try {
      const count = await countTableRows({ containerId: current().containerId, sorts: [] });
      if (active) hasRecords.value = count > 0;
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
        throw new Error(result ? formatGridWriteFailure(translate, result) : '当前表无法写入。');
      }
      close();
      return result.result;
    } catch (e) {
      // 建列失败时用户仍在编辑表单，新增记录没有表单可承载错误。
      if (name !== undefined) error.value = errorToString(e);
      else showWorkspaceNotification(errorToString(e), 'error');
      return;
    } finally {
      busy.value = false;
    }
  }
  function addRow() {
    const table = current();
    return submit(() =>
      createTableRow({
        source: table.source,
        containerId: table.containerId,
        filter: table.filter,
        sorts: table.sorts,
        asOf: table.asOf,
        groupDateUnit: table.groupDateUnit,
        columns: columns(),
        hiddenColumns: table.hiddenColumns,
        afterRowId: null,
        append: true,
        translate,
        openRowDetail: onOpenRowDetail,
        isActive: () => Boolean(scope?.active),
      })
    );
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
    // 一次提交建出的几列记成一步：按一次撤销全部移除，再按一次重做全部恢复。
    recordTableUndoStep(containerId, {
      kind: 'columnCreate',
      columns: created.map(column => ({ columnId: column.columnId, columnLabel: column.name })),
    });
    onColumnCreated?.(first.columnId);
  }
  return {
    open,
    busy,
    error,
    type,
    taskType,
    hasRecords,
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
