import type {
  BaseRowWindowRequest,
  BaseTableChange,
  BaseRowWindow,
  BaseWindowRow,
  BaseRowWindowSource,
} from '../../../shared/definitions/rowWindow';
import { readWindowDelta } from '../rowWindowTransport';

interface RecentPage {
  readonly nextStart: number;
  readonly nextCursor: string | null;
  readonly generation: number;
  rows: readonly BaseWindowRow[];
}

/** 只为最近的视口与预取块保留投影。普通滚动仍按窗口批读，换视图释放所有引用。 */
export function createWindowUpdates(transport: BaseRowWindowSource) {
  const pages = new Map<string, RecentPage>();
  let generation = 0;
  let reading = 0;
  function invalidate(change: BaseTableChange) {
    generation++;
    if (change.rows === null || change.definitionChanged) {
      pages.clear();
      return false;
    }
    const dirty = new Set(change.rows.map(row => row.rowId));
    const located = new Set<string>();
    for (const page of pages.values())
      page.rows = page.rows.filter(row => {
        if (!dirty.has(row.rowId)) return true;
        located.add(row.rowId);
        return false;
      });
    return !reading && located.size === dirty.size;
  }
  function previousPage(request: BaseRowWindowRequest) {
    const { window } = request;
    const start =
      window.kind === 'range'
        ? window.start
        : [...pages.values()].find(p => p.nextCursor === window.after)?.nextStart;
    return start === undefined
      ? undefined
      : pages.get(JSON.stringify([request.group, start, request.columnIds]));
  }
  async function read(request: BaseRowWindowRequest, reloadTargets = false): Promise<BaseRowWindow> {
    reading++;
    try {
      const current = generation;
      // 目标改名不会推进行版本。重读时跳过旧投影，并将新标题留给后续增量读取。
      const previous = reloadTargets ? undefined : previousPage(request);
      let page: BaseRowWindow;
      if (previous && previous.generation < current && previous.rows.length) {
        const known = new Map(previous.rows.map(row => [row.rowId, row]));
        const delta = await readWindowDelta(
          request,
          previous.rows.map(({ rowId, version }) => ({ rowId, version }))
        );
        for (const row of delta.updates) known.set(row.rowId, row);
        page = {
          start: delta.start,
          nextCursor: delta.nextCursor,
          rows: delta.rowIds.map(id => {
            const row = known.get(id);
            if (!row) throw new Error('窗口增量缺少行。');
            return row;
          }),
        };
      } else page = await transport.readWindow(request);
      if (current === generation) {
        const key = JSON.stringify([request.group, page.start, request.columnIds]);
        pages.delete(key);
        pages.set(key, {
          nextCursor: page.nextCursor,
          nextStart: page.start + page.rows.length,
          generation: current,
          rows: page.rows,
        });
        const oldest = pages.keys().next();
        if (pages.size > 4 && !oldest.done) pages.delete(oldest.value);
      }
      return page;
    } finally {
      reading--;
    }
  }
  return { invalidate, read };
}
