import { clipAgentText } from '../../../backend/shared/clipAgentText';
import type { BaseRowQuery, BaseRowWindowSource } from '../../../shared/definitions/rowWindow';

/** 命中行的标题只给开头，够认出是哪一行；全文用 read row。 */
const FIND_TITLE_LIMIT = 200;
/** 相邻命中相差不超过这么多行时合成一次读取，避免每个命中各查一次。 */
const RUN_GAP = 20;

/** 把升序的命中行号合成几段连续读取的区间，每段读 [start, start + limit)。 */
export function findHitRuns(indices: readonly number[]) {
  const runs: { start: number; limit: number }[] = [];
  for (const index of [...indices].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && index - (last.start + last.limit - 1) <= RUN_GAP) last.limit = index - last.start + 1;
    else runs.push({ start: index, limit: 1 });
  }
  return runs;
}

/**
 * 查找只返回行号；Agent 拿行号还得再读一遍才知道命中的是哪一行。这里按同一查询补上行 ID 和标题。
 * 查找与补读之间表被改了时，行号可能对不上：读不到的行号不给 matches 项，调用方按 version 从头查。
 */
export async function findMatches(
  source: Pick<BaseRowWindowSource, 'readWindow'>,
  query: BaseRowQuery,
  indices: readonly number[],
  titleColumnId: string | undefined
) {
  const byIndex = new Map<number, { rowId: string; version: number; title: string | null }>();
  for (const run of findHitRuns(indices)) {
    const page = await source.readWindow({
      ...query,
      columnIds: titleColumnId ? [titleColumnId] : [],
      window: { kind: 'range', start: run.start, limit: run.limit },
    });
    page.rows.forEach((row, offset) => {
      const value = titleColumnId ? row.cells[titleColumnId] : undefined;
      byIndex.set(page.start + offset, {
        rowId: row.rowId,
        version: row.version,
        title: typeof value === 'string' && value.trim() ? clipAgentText(value, FIND_TITLE_LIMIT) : null,
      });
    });
  }
  return indices.flatMap(index => {
    const hit = byIndex.get(index);
    return hit ? [{ index, ...hit }] : [];
  });
}
