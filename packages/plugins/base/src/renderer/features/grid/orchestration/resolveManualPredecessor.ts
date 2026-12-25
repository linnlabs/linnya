import type { BaseRowQuery, BaseRowWindowSource } from '@plugin/base/shared';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';

export interface ResolveManualPredecessorOptions {
  readonly source: BaseRowWindowSource;
  readonly containerId: string;
  readonly columnId: string | undefined;
  readonly rowId: string;
  readonly translate?: GridTranslateFn;
}

/**
 * 查这条记录在整张表手工行序里的真实前一行（已在最前则为 null）。
 * 不带当前视图的筛选和分组：屏幕上的前一行可能隔着被隐藏的记录，也可能属于别的泳道，
 * 拿它当撤销位置会让记录错位；筛选结果里的第一行还会被误当成整表第一行。
 */
export async function resolveManualPredecessor(
  options: ResolveManualPredecessorOptions
): Promise<string | null> {
  const translate = options.translate ?? defaultGridMessageTranslate;
  const resolveFailed = () =>
    new Error(formatGridMessage(translate, 'base.grid.row.reorderResolveFailed'));
  const query: BaseRowQuery = { containerId: options.containerId, sorts: [] };
  const index = await options.source.locate(query, options.rowId);
  if (index === null) throw resolveFailed();
  if (index === 0) return null;
  if (!options.columnId) throw resolveFailed();
  const page = await options.source.readWindow({
    ...query,
    columnIds: [options.columnId],
    window: { kind: 'range', start: index - 1, limit: 1 },
  });
  const predecessor = page.rows[0]?.rowId;
  if (!predecessor) throw resolveFailed();
  return predecessor;
}
