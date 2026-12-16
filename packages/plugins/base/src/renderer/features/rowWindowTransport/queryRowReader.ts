import type { BaseRowWindowSource } from '@plugin/base/shared';
import type { BaseQueryRowReader } from '../grid/definitions/gridTypes';

/**
 * 把本来就照传入查询读的数据源（宿主的行窗口传输、开发页的合成源）包成“按给定查询读”的入口。
 * 不能拿表格页按视图读的 `table.source` 来包：它会把筛选和排序换成当前视图的。
 */
export function readRowsByQuery(
  source: Pick<BaseRowWindowSource, 'readWindow' | 'count' | 'locate'>
): BaseQueryRowReader {
  return {
    reads: 'given-query',
    readWindow: request => source.readWindow(request),
    count: query => source.count(query),
    locate: (query, rowId) => source.locate(query, rowId),
  };
}
