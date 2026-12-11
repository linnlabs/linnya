import type { SemanticRecordPort, SemanticRecordQuery } from '@plugin/backend/semanticRecords';
import type { BaseColumn } from '../baseDocument/layout';
import { isNumberStorageColumn } from '../../../shared/definitions/columnTypes';
import { setImmediate } from 'node:timers/promises';
import { scanRecordPages } from '../rowWindow/scanRecords';

/** 统计不依赖显示顺序或逐格来源。一遍扫描当前读快照，只保留每列的累加值。 */
export async function viewStatistics(
  records: SemanticRecordPort,
  query: SemanticRecordQuery,
  columns: readonly BaseColumn[]
) {
  const fields = columns.map(c => c.columnId);
  const totals = columns.map(col => ({
    id: col.columnId,
    filled: 0,
    number: isNumberStorageColumn(col.type) ? { sum: 0, min: Infinity, max: -Infinity } : null,
  }));
  let count = 0;
  // 游标绑定记录、定义及排序水位，页间让出后端线程时不会拼接不同版本的结果。
  for (const page of scanRecordPages(records, { ...query, sort: { kind: 'manual' } }, fields)) {
    for (const row of page.rows) {
      count++;
      for (const t of totals) {
        const value = row.values[t.id];
        if (value === undefined) continue;
        t.filled++;
        if (t.number && typeof value === 'number') {
          t.number.sum += value;
          t.number.min = Math.min(t.number.min, value);
          t.number.max = Math.max(t.number.max, value);
        }
      }
    }
    if (page.hasNext) await setImmediate();
  }
  return {
    count,
    columns: Object.fromEntries(
      totals.map(
        t =>
          [
            t.id,
            {
              filled: t.filled,
              unfilled: count - t.filled,
              ...(t.number && {
                numeric: {
                  sum: t.number.sum,
                  min: t.filled ? t.number.min : null,
                  max: t.filled ? t.number.max : null,
                  average: t.filled ? t.number.sum / t.filled : null,
                },
              }),
            },
          ] as const
      )
    ),
  };
}
