import type { BaseRowQuery, BaseWindowRow } from '@plugin/base/shared';
import type { BaseGridTableSource } from '../../grid';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import type { BaseRecordDetailLoadResult } from '../definitions/recordDetailTypes';

export interface ReadRecordDetailOptions {
  readonly table: BaseGridTableSource;
  readonly rowId: string;
  readonly columnIds: readonly string[];
  /** 跨异步边界后判断调用是否已过期；过期时提前终止，避免继续发起全表兜底查询。 */
  readonly isStale?: () => boolean;
}

/**
 * 按当前视图顺序定位并读取单条记录（含全部可见与隐藏列）；若记录已被当前筛选排除，
 * 则按容器全表回读，避免已打开或跳转到的记录无故消失。
 * 供面板自身刷新与打开前预读共用，确保两者查询与兜底语义完全一致。
 */
export async function readRecordDetail(
  options: ReadRecordDetailOptions
): Promise<BaseRecordDetailLoadResult | null> {
  const { table, rowId, columnIds, isStale } = options;
  const viewQuery = buildViewRowQuery(table);
  const containerQuery: BaseRowQuery = {
    containerId: table.containerId,
    sorts: [],
  };

  const [viewIdx, total] = await Promise.all([
    table.source.locate(viewQuery, rowId),
    table.source.count(viewQuery),
  ]);
  if (isStale?.()) return null;

  let loadedRow: BaseWindowRow | null = null;
  if (viewIdx !== null) {
    const win = await table.source.readWindow({
      ...viewQuery,
      columnIds,
      window: { kind: 'range', start: viewIdx, limit: 1 },
    });
    if (isStale?.()) return null;
    loadedRow = win.rows[0] ?? null;
  } else {
    // 若当前记录已被筛选条件排除，仍按容器全表回读，避免已打开的详情突然失踪。
    const fallbackIdx = await table.source.locate(containerQuery, rowId);
    if (isStale?.()) return null;
    if (fallbackIdx !== null) {
      const win = await table.source.readWindow({
        ...containerQuery,
        columnIds,
        window: { kind: 'range', start: fallbackIdx, limit: 1 },
      });
      if (isStale?.()) return null;
      loadedRow = win.rows[0] ?? null;
    }
  }

  if (!loadedRow || loadedRow.rowId !== rowId) {
    return {
      rowId,
      row: null,
      notFound: true,
      nav: { index: null, total, canPrev: false, canNext: false },
    };
  }

  return {
    rowId,
    row: loadedRow,
    notFound: false,
    nav: {
      index: viewIdx,
      total,
      canPrev: viewIdx !== null && viewIdx > 0,
      canNext: viewIdx !== null && viewIdx + 1 < total,
    },
  };
}
