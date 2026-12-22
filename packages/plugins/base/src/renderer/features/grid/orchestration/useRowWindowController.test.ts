import type { BaseRowChange, BaseRowQuery, BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import { useRowWindowController } from './useRowWindowController';

function flushMicrotasks(turns = 12): Promise<void> {
  return new Promise(resolve => {
    let left = turns;
    const next = () => (--left ? queueMicrotask(next) : resolve());
    queueMicrotask(next);
  });
}

describe('useRowWindowController', () => {
  it('coalesces synchronous row notifications from one commit into a single window reread', async () => {
    const listeners = new Set<(change: BaseRowChange) => void>();
    const rows: BaseWindowRow[] = [
      { rowId: 'r1', version: 1, cells: { c0: '一' } },
      { rowId: 'r2', version: 1, cells: { c0: '二' } },
    ];
    let countCalls = 0;
    let windowCalls = 0;
    const source: BaseRowWindowSource = {
      async readWindow() {
        windowCalls += 1;
        return { start: 0, rows: rows.map(row => ({ ...row })), nextCursor: null };
      },
      async count() {
        countCalls += 1;
        return rows.length;
      },
      async locate() {
        return 0;
      },
      subscribe(_containerId, listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };
    const query = ref<BaseRowQuery>({
      containerId: 'tbl',
      sorts: [{ columnId: 'c0', direction: 'asc' }],
    });
    const scope = effectScope();
    const controller = scope.run(() =>
      useRowWindowController({
        source: ref(source),
        query,
        identity: ref('tbl:sorted'),
        enabled: ref(true),
        windowRevision: ref(0),
        prefetchEnabled: ref(false),
        viewportFor: count => ({
          totalRows: count,
          visibleFirst: 0,
          visibleLast: Math.max(0, count - 1),
          renderFirst: 0,
          renderLast: Math.max(0, count - 1),
          columnIds: ['c0'],
        }),
        prepareSelection: async () => () => true,
        onPublish: () => {},
        deferRefresh: () => false,
        showsEditStamp: () => false,
      })
    );
    if (!controller) throw new Error('expected controller');
    await flushMicrotasks();
    expect(countCalls).toBe(1);
    expect(windowCalls).toBe(1);

    // 同一事务的变更按行逐条送达；排序视图只需要重读一次窗口。
    for (const rowId of ['r1', 'r2', 'r1']) {
      for (const listener of listeners) {
        listener({ containerId: 'tbl', rowId, version: 2 });
      }
    }
    await flushMicrotasks();
    expect(countCalls).toBe(2);
    expect(windowCalls).toBe(2);
    scope.stop();
  });
});
