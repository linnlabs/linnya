import { nextTick } from 'vue';
import type {
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, effectScope, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { serializeGroupKey } from '../functions/gridGrouping';
import { useGridFind } from './useGridFind';
import { useGridGrouping } from './useGridGrouping';

describe('useGridGrouping and useGridFind', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 160 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
    { id: 'c2', label: '状态', type: 'status', width: 120 },
    { id: 'c3', label: '网址', type: 'url', width: 160 },
  ];

  it('loads groups, keeps collapse state local, and lazily fetches only visible expanded groups', async () => {
    const requestedGroups: string[] = [];
    const groupRows: Record<string, readonly BaseWindowRow[]> = {
      todo: [
        { rowId: 'r0', version: 1, cells: { c0: '待办甲', c2: 'todo' } },
        { rowId: 'r1', version: 1, cells: { c0: '待办乙', c2: 'todo' } },
      ],
      done: [{ rowId: 'r2', version: 1, cells: { c0: '完成甲', c2: 'done' } }],
    };

    const source: BaseRowWindowSource = {
      async groups() {
        return {
          groups: [
            { key: 'todo', count: 2 },
            { key: 'done', count: 1 },
          ],
          version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow(req) {
        const key = String(req.group?.key ?? '');
        requestedGroups.push(key);
        const list = groupRows[key] ?? [];
        const start = req.window.kind === 'range' ? req.window.start : 0;
        return { start, rows: list.slice(start, start + req.window.limit), nextCursor: null };
      },
      async count() {
        return 3;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'unused' };
      },
    };

    const scope = effectScope();
    const grouping = scope.run(() =>
      useGridGrouping({
        source: ref(source),
        containerId: ref('tbl_1'),
        filter: ref(undefined),
        sorts: ref([]),
        groupColumnId: computed(() => 'c2'),
        prefetchEnabled: ref(false),
      })
    );
    if (!grouping) throw new Error('expected grouping');

    await Promise.resolve();
    await Promise.resolve();
    expect(grouping.isGrouped.value).toBe(true);
    expect(grouping.totalFlatRows.value).toBe(5); // header(todo) + 2 + header(done) + 1

    // 仅请求前 2 行（只命中 todo 组），done 组不应被提前拉取。
    grouping.syncViewport({
      visibleFirst: 0,
      visibleLast: 1,
      renderFirst: 0,
      renderLast: 1,
      columnIds: ['c0', 'c2'],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(requestedGroups).toEqual(['todo']);
    expect(grouping.resolveFlatRow(0)).toMatchObject({ kind: 'group-header' });
    expect(grouping.getDataRow(1)?.rowId).toBe('r0');

    // 本地折叠 todo 后，flatIndex=1 变为 done 组头，totalFlatRows 缩减为 3。
    grouping.toggleGroupCollapsed(serializeGroupKey('todo'));
    expect(grouping.totalFlatRows.value).toBe(3);
    expect(grouping.resolveFlatRow(1)).toMatchObject({
      kind: 'group-header',
      section: { key: 'done' },
    });
    scope.stop();
  });

  it('evicts offscreen groups across the table and reloads the correct row on return', async () => {
    const keys = Array.from({ length: 65 }, (_, i) => 'group-' + i);
    const source: BaseRowWindowSource = {
      groups: async () => ({
        groups: keys.map(key => ({ key, count: 1 })),
        version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
      }),
      count: async () => keys.length,
      readWindow: async request => ({
        start: 0,
        nextCursor: null,
        rows: [
          {
            rowId: String(request.group?.key),
            version: 1,
            cells: { title: String(request.group?.key) },
          },
        ],
      }),
      locate: async () => null,
      subscribe: () => () => {},
      writeCell: async () => ({ ok: false, code: 'not_found', message: 'unused' }),
    };
    const scope = effectScope();
    try {
      const grouping = scope.run(() =>
        useGridGrouping({
          source: ref(source),
          containerId: ref('table'),
          filter: ref(),
          sorts: ref([]),
          groupColumnId: computed(() => 'group'),
          prefetchEnabled: ref(false),
        })
      );
      if (!grouping) throw new Error('expected grouping');
      await vi.waitFor(() => expect(grouping.totalFlatRows.value).toBe(2 * keys.length));
      const visit = async (i: number) => {
        const index = 2 * i + 1;
        grouping.syncViewport({
          visibleFirst: index,
          visibleLast: index,
          renderFirst: index,
          renderLast: index,
          columnIds: ['title'],
        });
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        expect(grouping.getDataRow(index)?.rowId).toBe(keys[i]);
      };
      for (const i of keys.keys()) await visit(i);
      expect(grouping.getAggregatedStats()).toMatchObject({
        cachedBlocks: 60,
        totalRequests: 65,
        evictedBlocks: 5,
      });
      await visit(0);
      expect(grouping.getAggregatedStats()).toMatchObject({
        cachedBlocks: 60,
        totalRequests: 66,
        evictedBlocks: 6,
      });
    } finally {
      scope.stop();
    }
  });

  it('finds only text/url columns, restarts on version watermark change, and expands collapsed group on jump', async () => {
    const findCalls: Array<{
      readonly columnIds: readonly string[];
      readonly groupKey: unknown;
      readonly fromIndex: number;
    }> = [];
    let callNum = 0;

    const source: BaseRowWindowSource = {
      async groups() {
        return {
          groups: [
            { key: 'todo', count: 3 },
            { key: 'done', count: 3 },
          ],
          version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async find(query, search) {
        callNum += 1;
        findCalls.push({
          columnIds: search.columnIds,
          groupKey: query.group?.key ?? null,
          fromIndex: search.fromIndex,
        });
        if (query.group?.key === 'todo') {
          return {
            indices: [1],
            version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
          };
        }
        return {
          indices: [2],
          version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow() {
        return { start: 0, rows: [], nextCursor: null };
      },
      async count() {
        return 6;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'unused' };
      },
    };

    const scrolledTo: number[] = [];
    const scope = effectScope();
    const result = scope.run(() => {
      const grouping = useGridGrouping({
        source: ref(source),
        containerId: ref('tbl_1'),
        filter: ref(undefined),
        sorts: ref([]),
        groupColumnId: computed(() => 'c2'),
        prefetchEnabled: ref(false),
      });
      const gridFind = useGridFind({
        source: ref(source),
        containerId: ref('tbl_1'),
        filter: ref(undefined),
        sorts: ref([]),
        resolvedColumns: computed(() => columns),
        isGrouped: grouping.isGrouped,
        groupColumnId: computed(() => 'c2'),
        groupSections: grouping.sections,
        expandGroup: grouping.expandGroup,
        scrollToFlatRow: flatIdx => scrolledTo.push(flatIdx),
      });
      return { grouping, gridFind };
    });
    if (!result) throw new Error('expected result');

    await Promise.resolve();
    await Promise.resolve();

    await nextTick();
    // 先把 done 组折叠；查找命中 done 组第 2 行，切到第 2 条命中时应自动展开 done 并跳到对应扁平行。
    const doneKeyId = serializeGroupKey('done');
    result.grouping.toggleGroupCollapsed(doneKeyId);
    expect(result.grouping.sections.value[1].collapsed).toBe(true);

    result.gridFind.setQuery('关键');
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }

    expect(callNum).toBe(2);
    // 查找只传 text 和 url 列（c0、c3），不传 number（c1）或 status（c2）。
    expect(findCalls[0].columnIds).toEqual(['c0', 'c3']);
    expect(result.gridFind.state.value.matchCount).toBe(2);
    expect(result.gridFind.state.value.activeIndex).toBe(0);
    expect(scrolledTo).toEqual([2]); // todo header=0, row0=1, row1=2

    // 下一个命中在已折叠的 done 组 -> 自动展开并滚动到 flatIndex = 4(done header) + 1 + 2 = 7
    result.gridFind.nextMatch();
    expect(result.grouping.sections.value[1].collapsed).toBe(false);
    expect(result.gridFind.state.value.activeIndex).toBe(1);
    expect(scrolledTo).toEqual([2, 7]);

    // 上一个回到首条
    result.gridFind.prevMatch();
    expect(result.gridFind.state.value.activeIndex).toBe(0);
    expect(scrolledTo).toEqual([2, 7, 2]);
    scope.stop();
  });

  it('keeps group caches warm on confirmed local writes to non-group columns and reloads on group-column or external writes', async () => {
    let groupsCalls = 0;
    const listeners = new Set<(change: { containerId: string; rowId: string; version: number }) => void>();
    const source: BaseRowWindowSource = {
      async groups() {
        groupsCalls += 1;
        return {
          groups: [{ key: 'todo', count: 2 }],
          version: { dataRevision: groupsCalls, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow() {
        return {
          start: 0,
          nextCursor: null,
          rows: [
            { rowId: 'r0', version: 1, cells: { c0: '任务 0', c1: 10, c2: 'todo' } },
            { rowId: 'r1', version: 1, cells: { c0: '任务 1', c1: 20, c2: 'todo' } },
          ],
        };
      },
      async count() {
        return 2;
      },
      async locate() {
        return 0;
      },
      subscribe(_id, listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async writeCell(req) {
        return {
          ok: true,
          result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
        };
      },
    };

    const scope = effectScope();
    const grouping = scope.run(() =>
      useGridGrouping({
        source: ref(source),
        containerId: ref('tbl_g'),
        filter: ref(undefined),
        sorts: ref([]),
        groupColumnId: computed(() => 'c2'),
        prefetchEnabled: ref(false),
      })
    );
    if (!grouping) throw new Error('expected grouping');

    await Promise.resolve();
    await Promise.resolve();
    grouping.syncViewport({
      visibleFirst: 0,
      visibleLast: 2,
      renderFirst: 0,
      renderLast: 2,
      columnIds: ['c0', 'c1', 'c2'],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(groupsCalls).toBe(1);
    expect(grouping.getDataRow(1)?.cells.c1).toBe(10);

    // 模拟 writeCell 同步发出 subscribe 变更通知，随后本端立刻调用 applyConfirmedCellWrite 写非分组列 c1。
    for (const fn of listeners) fn({ containerId: 'tbl_g', rowId: 'r0', version: 2 });
    grouping.applyConfirmedCellWrite('r0', 'c1', 999, 2);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(groupsCalls).toBe(1);
    expect(grouping.getDataRow(1)?.cells.c1).toBe(999);
    expect(grouping.getDataRow(1)?.version).toBe(2);

    // 外部变更（未经本端确认的版本 3）必须触发 reloadGroups。
    for (const fn of listeners) fn({ containerId: 'tbl_g', rowId: 'r1', version: 3 });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(groupsCalls).toBe(2);

    // 变更刚到就离开：排着队的刷新不再发出。
    for (const fn of listeners) fn({ containerId: 'tbl_g', rowId: 'r1', version: 4 });
    scope.stop();
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(groupsCalls).toBe(2);
  });

  it('passes raw relation group keys (target, unavailable, and null) back to readWindow without loss', async () => {
    const requestedGroups: unknown[] = [];
    const targetKey = { kind: 'record', id: 'target_hero' } as const;
    const unavailableKey = { kind: 'unavailable' } as const;
    const source: BaseRowWindowSource = {
      async groups() {
        return {
          groups: [
            { key: targetKey, count: 1, label: '主角人物卡' },
            { key: unavailableKey, count: 1, label: '目标不可用' },
            { key: null, count: 1 },
          ],
          version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow(req) {
        requestedGroups.push(req.group);
        const key = req.group?.key;
        const id =
          key === null
            ? 'r_empty'
            : typeof key === 'object' && key.kind === 'unavailable'
              ? 'r_unavail'
              : 'r_target';
        return {
          start: 0,
          nextCursor: null,
          rows: [{ rowId: id, version: 1, cells: { c0: id } }],
        };
      },
      async count() {
        return 3;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell(req) {
        return {
          ok: true,
          result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
        };
      },
    };

    const scope = effectScope();
    const grouping = scope.run(() =>
      useGridGrouping({
        source: ref(source),
        containerId: ref('tbl_rel'),
        filter: ref(undefined),
        sorts: ref([]),
        groupColumnId: computed(() => 'c_rel'),
        prefetchEnabled: ref(false),
      })
    );
    if (!grouping) throw new Error('expected grouping');

    await Promise.resolve();
    await Promise.resolve();
    grouping.syncViewport({
      visibleFirst: 0,
      visibleLast: 5,
      renderFirst: 0,
      renderLast: 5,
      columnIds: ['c0', 'c_rel'],
    });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    expect(grouping.sections.value.map(s => s.label)).toEqual(['主角人物卡', '目标不可用', undefined]);
    expect(requestedGroups).toEqual([
      { columnId: 'c_rel', key: targetKey },
      { columnId: 'c_rel', key: unavailableKey },
      { columnId: 'c_rel', key: null },
    ]);
    expect(grouping.getDataRow(1)?.rowId).toBe('r_target');
    expect(grouping.getDataRow(3)?.rowId).toBe('r_unavail');
    expect(grouping.getDataRow(5)?.rowId).toBe('r_empty');
    scope.stop();
  });
});
