// @vitest-environment jsdom
import type { BaseRowWindowSource } from '@plugin/base/shared';
import { createApp, defineComponent, h, shallowRef, type VNodeChild } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { BaseBoardView } from '../board';
import { BaseGalleryView } from '../gallery';
import { BaseGrid, countFilterConditions, type BaseGridColumn, type BaseGridTableSource } from '../grid';

const COLUMNS: readonly BaseGridColumn[] = [
  { id: 'title', label: '任务', type: 'text', width: 200 },
  {
    id: 'status',
    label: '状态',
    type: 'status',
    width: 120,
    options: [{ id: 'todo', name: '待办', category: 'todo', color: 'gray' }],
  },
];
const NO_MATCH = { kind: 'all', terms: [{ kind: 'equals', fieldId: 'title', value: '不存在' }] } as const;
const version = { dataRevision: 1, definitionRevision: 1, orderRevision: 1 };

/** 带筛选时没有命中；去掉筛选后有三条，但要等放行才返回，停在“条件已换、结果未到”的时刻。 */
function createGatedSource() {
  let release = () => {};
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  let waiting = 0;
  async function total(filtered: boolean): Promise<number> {
    if (filtered) return 0;
    waiting += 1;
    await gate;
    return 3;
  }
  const source: BaseRowWindowSource = {
    count: query => total(countFilterConditions(query.filter) > 0),
    async groups(query) {
      const count = await total(countFilterConditions(query.filter) > 0);
      return { groups: count ? [{ key: 'todo', count }] : [], version };
    },
    async readWindow({ window }) {
      // 行内容晚于行数到达，才能看出视图有没有先摆出空卡片。
      await new Promise(resolve => setTimeout(resolve));
      const start = window.kind === 'range' ? window.start : 0;
      const rows = [0, 1, 2].slice(start, start + window.limit).map(index => ({
        rowId: `r${index}`,
        version: 1,
        cells: { title: `任务 ${index}`, status: 'todo' },
      }));
      return { start, rows, nextCursor: null };
    },
    locate: async () => 0,
    subscribe: () => () => {},
    writeCell: async request => ({
      ok: true,
      result: { rowId: request.rowId, columnId: request.columnId, version: 2 },
    }),
  };
  return { source, release, isWaiting: () => waiting > 0 };
}

const VIEWS: Readonly<Record<string, (table: BaseGridTableSource) => VNodeChild>> = {
  表格: table => h(BaseGrid, { table, columns: COLUMNS }),
  分组表格: table => h(BaseGrid, { table: { ...table, groupColumnId: 'status' }, columns: COLUMNS }),
  看板: table => h(BaseBoardView, { table, columns: COLUMNS, titleColumnId: 'title', groupColumnId: 'status' }),
  画廊: table => h(BaseGalleryView, { table, columns: COLUMNS, titleColumnId: 'title' }),
  分组画廊: table => h(BaseGalleryView, { table, columns: COLUMNS, titleColumnId: 'title', groupColumnId: 'status' }),
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.restoreAllMocks();
});

it.each(Object.keys(VIEWS))('%s清除筛选后保留“无匹配记录”，直到记录到齐一次换上，不闪出空表', async name => {
  for (const key of ['clientWidth', 'offsetWidth'] as const) {
    vi.spyOn(HTMLElement.prototype, key, 'get').mockReturnValue(720);
  }
  for (const key of ['clientHeight', 'offsetHeight'] as const) {
    vi.spyOn(HTMLElement.prototype, key, 'get').mockReturnValue(420);
  }
  const { source, release, isWaiting } = createGatedSource();
  const base = { source, containerId: 'tasks', columnIds: COLUMNS.map(({ id }) => id), sorts: [] };
  const table = shallowRef<BaseGridTableSource>({ ...base, filter: NO_MATCH });
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(defineComponent({ setup: () => () => VIEWS[name]?.(table.value) }));
  app.mount(host);
  cleanups.push(() => {
    app.unmount();
    host.remove();
  });
  const noMatch = () => host.querySelector('[data-empty-clear-filter]');
  await vi.waitFor(() => expect(noMatch()).not.toBeNull());

  table.value = { ...base };
  await vi.waitFor(() => expect(isWaiting()).toBe(true));
  await new Promise(resolve => setTimeout(resolve));
  expect(noMatch()).not.toBeNull();

  // 换上的每一步都要有内容：既不是空表，也不是“正在读取”的空卡片。
  const unfinished: string[] = [];
  const observer = new MutationObserver(() => {
    if (!noMatch() && !host.textContent?.includes('任务 0')) unfinished.push(host.textContent ?? '');
  });
  observer.observe(host, { childList: true, subtree: true, characterData: true, attributes: true });
  cleanups.push(() => observer.disconnect());
  release();
  await vi.waitFor(() => {
    expect(noMatch()).toBeNull();
    expect(host.textContent).toContain('任务 0');
  });
  expect(unfinished).toEqual([]);
});
