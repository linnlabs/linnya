import type { JsonValue } from '@app/schemas';
import type { BaseRowEditReceipt, BaseRowWindowSource, BaseSort, BaseView } from '@plugin/base/shared';
import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import type { BaseGridColumn, BaseGridDateGroupUnit } from '../definitions/gridTypes';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';
import { buildFilterNewRowCells } from '../functions/filterNewRowCells';
import { normalizeFilterToBaseFilter } from '../functions/gridViewQuery';
import { recordTableUndoStep } from './useTableUndoHistory';

export interface CreateTableRowInput {
  readonly source: BaseRowWindowSource;
  readonly containerId: string;
  readonly filter?: BaseView['filter'];
  readonly sorts?: readonly BaseSort[];
  readonly asOf?: number;
  readonly groupDateUnit?: BaseGridDateGroupUnit;
  readonly columns: readonly BaseGridColumn[];
  readonly hiddenColumns?: readonly BaseGridColumn[];
  readonly afterRowId: string | null;
  /** 追加到整张表末尾（工具条与底部新建记录），忽略 afterRowId。 */
  readonly append?: boolean;
  /** 调用方自己指定的单元格（分组、泳道、卡片标题）优先于筛选推出的值。 */
  readonly cells?: Readonly<Record<string, JsonValue>>;
  readonly translate: GridTranslateFn;
  /** 打开新记录详情；页面已关闭时由 isActive 拦下，不再操作。 */
  readonly openRowDetail?: (rowId: string) => void;
  readonly isActive?: () => boolean;
  readonly today?: Date;
}

function hasViewFilter(filter: BaseView['filter'] | undefined): boolean {
  if (!filter) return false;
  const normalized = normalizeFilterToBaseFilter(filter);
  return (
    normalized.kind === 'any' ||
    normalized.terms.length > 0 ||
    (normalized.relativeDates?.length ?? 0) > 0
  );
}

function allTableColumns(
  columns: readonly BaseGridColumn[],
  hiddenColumns: readonly BaseGridColumn[] | undefined
): readonly BaseGridColumn[] {
  const byId = new Map<string, BaseGridColumn>();
  for (const column of columns) byId.set(column.id, column);
  for (const column of hiddenColumns ?? []) {
    if (!byId.has(column.id)) byId.set(column.id, column);
  }
  return [...byId.values()];
}

/**
 * 五个单条新建入口共用的落库步骤：按筛选补齐必填格、写入、记一步撤销；
 * 新记录被当前筛选挡在视图外时通知并提供“查看记录”。
 */
export async function createTableRow(input: CreateTableRowInput): Promise<BaseRowEditReceipt> {
  const { source, containerId, filter, translate } = input;
  const addRow = source.operations?.addRow;
  const appendRow = source.operations?.appendRow;
  if (!addRow || (input.append && !appendRow)) {
    return {
      ok: false,
      code: 'unavailable',
      message: formatGridMessage(translate, 'base.grid.row.insertUnavailable'),
    };
  }
  const columns = allTableColumns(input.columns, input.hiddenColumns);
  const filterCells = buildFilterNewRowCells({
    filter,
    columns,
    today: input.today ?? new Date(),
  });
  const cells: Record<string, JsonValue> = { ...filterCells, ...(input.cells ?? {}) };
  const cellFields = Object.keys(cells).length > 0 ? { cells } : {};
  const receipt =
    input.append && appendRow
      ? await appendRow({ containerId, ...cellFields })
      : await addRow({ containerId, afterRowId: input.afterRowId, ...cellFields });
  if (!receipt.ok) return receipt;
  const rowId = receipt.result.rowId;
  recordTableUndoStep(containerId, {
    kind: 'addRows',
    rows: [{ rowId, baseVersion: 0, version: receipt.result.version }],
  });
  if (hasViewFilter(filter)) {
    const located = await source.locate(
      buildViewRowQuery({
        containerId,
        filter,
        sorts: input.sorts,
        asOf: input.asOf,
        groupDateUnit: input.groupDateUnit,
      }),
      rowId
    );
    if (located === null) {
      showWorkspaceNotification(
        formatGridMessage(translate, 'base.grid.row.newRecordHidden'),
        'info',
        {
          action: {
            label: formatGridMessage(translate, 'base.grid.row.newRecordHiddenAction'),
            onClick() {
              // 宿主短提示可能比表格页活得久；页面已卸载时点击不操作。
              if (input.isActive && !input.isActive()) return;
              input.openRowDetail?.(rowId);
            },
          },
        }
      );
    }
  }
  return receipt;
}
