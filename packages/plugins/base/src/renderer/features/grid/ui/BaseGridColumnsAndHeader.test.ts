// @vitest-environment jsdom
import type { BaseFilter, BaseRowWindowSource, BaseSort, BaseView, BaseViewOrder } from '@plugin/base/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, shallowRef } from 'vue';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';
import BaseGridViewToolbar from './BaseGridViewToolbar.vue';

const COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c_title', label: '标题', type: 'text', width: 160, storedWidth: 160 },
  { id: 'c_num', label: '金额', type: 'number', width: 120 },
  { id: 'c_date', label: '截止日期', type: 'date', width: 130 },
  { id: 'c_rel', label: '关联', type: 'relation', width: 140 },
  { id: 'c_img', label: '配图', type: 'image', width: 120 },
];
const TAG_COLUMN: BaseGridColumn = {
  id: 'c_tag',
  label: '标签',
  type: 'multi_select',
  width: 140,
  options: [
    { id: 'a', name: '甲', color: 'blue' },
    { id: 'b', name: '乙' },
  ],
};

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

// 方向键和筛选会把高亮项滚到可见，jsdom 不实现滚动。
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

describe('header column type icons, column menu query shortcuts, and visible columns panel', () => {
  it('renders column type icons before header labels and invokes toolbar sort/filter/group via column menu', async () => {
    const columns = [...COLUMNS, TAG_COLUMN];
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(960);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(960);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: 960,
      height: 400,
      right: 960,
      bottom: 400,
      toJSON: () => ({}),
    });

    const source: BaseRowWindowSource = {
      groups: async () => ({
        groups: [{ key: null, count: 1 }],
        version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
      }),
      readWindow: async () => ({
        start: 0,
        rows: [{ rowId: 'r0', version: 1, cells: { c_title: '测试', c_num: 10, c_date: '2026-12-08' } }],
        nextCursor: null,
      }),
      count: async () => 1,
      locate: async () => 0,
      subscribe: () => () => {},
      writeCell: async () => ({ ok: true, result: { rowId: 'r0', columnId: 'c_title', version: 2 } }),
    };

    const sortsRef = ref<readonly BaseSort[]>([]);
    const groupRef = ref<BaseView['group']>(null);
    const filterRef = ref<BaseFilter>({ kind: 'all', terms: [] });
    const toolbarRef = shallowRef<InstanceType<typeof BaseGridViewToolbar> | null>(null);

    const table = ref<BaseGridTableSource>({
      source,
      containerId: 'tbl_header',
      columnIds: columns.map(c => c.id),
      sorts: [],
    });

    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h('div', [
          h(BaseGridViewToolbar, {
            ref: toolbarRef,
            columns: columns,
            filter: filterRef.value,
            sorts: sortsRef.value,
            group: groupRef.value,
            'onUpdate:filter': (next: BaseFilter) => {
              filterRef.value = next;
            },
            'onUpdate:order': (next: BaseViewOrder) => {
              sortsRef.value = next.sorts;
              table.value = { ...table.value, sorts: next.sorts };
            },
            'onUpdate:group': (next: BaseView['group']) => {
              groupRef.value = next;
              table.value = { ...table.value, groupColumnId: next?.columnId };
            },
          }),
          h(BaseGrid, {
            table: table.value,
            columns: columns,
            groupColumnId: groupRef.value?.columnId,
            'onUpdate:order': (next: BaseViewOrder) => {
              sortsRef.value = next.sorts;
              table.value = { ...table.value, sorts: next.sorts };
            },
            'onUpdate:group': (next: BaseView['group']) => {
              groupRef.value = next;
              table.value = { ...table.value, groupColumnId: next?.columnId };
            },
            filter: filterRef.value,
            'onUpdate:filter': (next: BaseFilter) => {
              filterRef.value = next;
              // 新表还没有保存过视图：第一次改设置才存下默认视图，视图 ID 从空变成有值。
              table.value = { ...table.value, filter: next, viewId: 'view_default' };
            },
            onFilterByColumn: (columnId: string) => {
              toolbarRef.value?.openFilterForColumn(columnId);
            },
          }),
        ]),
    });

    const openMenuOf = (columnId: string) =>
      host
        .querySelector<HTMLElement>(`.base-grid__header-cell[data-column-id="${columnId}"]`)
        ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

    try {
      app.mount(host);
      await flushUi();

      // 1. 每个列头名称前都渲染对应列类型图标（数字 / 单选 / 人员已切至新图标）。
      for (const col of columns) {
        const header = host.querySelector<HTMLElement>(
          `.base-grid__header-cell[data-column-id="${col.id}"]`
        );
        expect(header, `header ${col.id} missing`).not.toBeNull();
        expect(
          header?.querySelector(`[data-column-type-icon="${col.type}"]`),
          `type icon for ${col.type} missing`
        ).not.toBeNull();
      }
      expect(
        host.querySelector('.base-grid__header-cell[data-column-id="c_num"] [data-icon="number-symbol"]')
      ).not.toBeNull();
      expect(
        host.querySelector('.base-grid__header-cell [data-icon="sigma"]')
      ).toBeNull();

      // 2. 图片列菜单仅显示“按此列筛选”（不可排序、不可分组）。
      host
        .querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c_img"]')
        ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await flushUi();
      expect(document.querySelector('.base-grid__menu-opt--query-sortAsc')).toBeNull();
      expect(document.querySelector('.base-grid__menu-opt--query-sortDesc')).toBeNull();
      expect(document.querySelector('.base-grid__menu-opt--query-groupBy')).toBeNull();
      expect(document.querySelector('.base-grid__menu-opt--query-filterBy')).not.toBeNull();

      // 3. 金额列菜单点击“按此列降序排序” -> 更新视图排序。
      host
        .querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c_num"]')
        ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await flushUi();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--query-sortDesc')?.click();
      await flushUi();
      expect(sortsRef.value).toEqual([{ columnId: 'c_num', direction: 'desc' }]);

      // 4. 关联列菜单点击“按此列分组” -> 启用分组（不可排序）。
      host
        .querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c_rel"]')
        ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await flushUi();
      expect(document.querySelector('.base-grid__menu-opt--query-sortAsc')).toBeNull();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--query-groupBy')?.click();
      await flushUi();
      expect(groupRef.value).toEqual({ columnId: 'c_rel' });

      // 5. 截止日期列菜单点击“按此列筛选” -> 打开工具条筛选面板并预填该列条件行。
      host
        .querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c_date"]')
        ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await flushUi();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--query-filterBy')?.click();
      await flushUi();
      const filterRow = document.querySelector<HTMLElement>(
        '[data-toolbar-popover="filter"] [data-filter-field-id="c_date"]'
      );
      expect(filterRow).not.toBeNull();
      expect(document.querySelectorAll('[data-toolbar-popover="filter"] [data-filter-field-id]')).toHaveLength(1);

      // 6. 已有这一列的条件时再次进入，接着改原来那条，不叠加；列头带上筛选标记。
      openMenuOf('c_date');
      await flushUi();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--query-filterBy')?.click();
      await flushUi();
      expect(filterRef.value.terms).toHaveLength(1);
      expect(host.querySelector('[data-header-filtered="c_date"]')).not.toBeNull();

      // 7. 标签列在菜单里就地连续勾选：菜单不关、不打开工具条面板，两次勾选落在同一条条件上。
      openMenuOf('c_tag');
      await flushUi();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--query-filterBy')?.click();
      await flushUi();
      const tagOptions = () =>
        Array.from(document.querySelectorAll<HTMLElement>('.base-grid__menu-opt--filter-option'));
      expect(tagOptions().map(option => option.textContent?.trim())).toEqual(['甲', '乙']);
      tagOptions()[0]?.click();
      await flushUi();
      tagOptions()[1]?.click();
      await flushUi();
      expect(tagOptions().map(option => option.getAttribute('aria-checked'))).toEqual(['true', 'true']);
      expect(filterRef.value.terms).toHaveLength(2);
      expect(filterRef.value.terms[1]).toEqual({
        kind: 'any_of',
        fieldId: 'c_tag',
        optionIds: ['a', 'b'],
      });
      expect(host.querySelector('[data-header-filtered="c_tag"]')).not.toBeNull();

      // 8. 清除只去掉这一列的条件并关闭菜单。
      document.querySelector<HTMLElement>('.base-grid__menu-opt--filter-clear')?.click();
      await flushUi();
      expect(filterRef.value.terms).toHaveLength(1);
      expect(host.querySelector('[data-header-filtered="c_tag"]')).toBeNull();
      expect(host.querySelector('.base-grid__header-cell--menu-open')).toBeNull();
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('toggles column visibility and drag-reorders visible columns in toolbar columns panel', async () => {
    const visibleIdsRef = ref<readonly string[]>(['c_title', 'c_num', 'c_date', 'c_rel']);
    const emittedLayouts: BaseView['visibleColumns'][] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: COLUMNS,
          visibleColumnIds: visibleIdsRef.value,
          'onUpdate:visibleColumns': (next: BaseView['visibleColumns']) => {
            emittedLayouts.push(next);
            visibleIdsRef.value = next.map(item => item.columnId);
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      // 角标显示 4/5（有 1 列隐藏）。
      expect(host.querySelector('[data-toolbar-badge="columns"]')?.textContent?.trim()).toBe('4/5');
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="columns"]')?.click();
      await nextTick();

      const popover = document.querySelector<HTMLElement>('[data-toolbar-popover="columns"]');
      expect(popover).not.toBeNull();

      // 标题列复选框禁用（固定首列不可隐藏）。
      const titleCheckbox = popover?.querySelector<HTMLInputElement>(
        '[data-columns-checkbox="c_title"] input[type="checkbox"]'
      );
      expect(titleCheckbox?.disabled).toBe(true);

      // 1. 勾选显示隐藏列 c_img。
      const imgCheckbox = popover?.querySelector<HTMLInputElement>(
        '[data-columns-checkbox="c_img"] input[type="checkbox"]'
      );
      imgCheckbox?.click();
      await nextTick();
      expect(visibleIdsRef.value).toEqual(['c_title', 'c_num', 'c_date', 'c_rel', 'c_img']);

      // 2. 取消勾选隐藏 c_date。
      const dateCheckbox = popover?.querySelector<HTMLInputElement>(
        '[data-columns-checkbox="c_date"] input[type="checkbox"]'
      );
      dateCheckbox?.click();
      await nextTick();
      expect(visibleIdsRef.value).toEqual(['c_title', 'c_num', 'c_rel', 'c_img']);

      // 3. 键盘 Alt+ArrowUp 把 c_rel 调到 c_num 前面（仍在 c_title 之后）。
      const relRow = popover?.querySelector<HTMLElement>(
        '[data-columns-panel-row="true"][data-column-id="c_rel"]'
      );
      relRow?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true })
      );
      await nextTick();
      expect(visibleIdsRef.value).toEqual(['c_title', 'c_rel', 'c_num', 'c_img']);

      // 4. 点击“全部显示”恢复全部 5 列并保留已调整的顺序。
      popover?.querySelector<HTMLButtonElement>('[data-columns-show-all="true"]')?.click();
      await nextTick();
      expect(visibleIdsRef.value).toEqual(['c_title', 'c_rel', 'c_num', 'c_img', 'c_date']);
      expect(emittedLayouts[emittedLayouts.length - 1]?.[0]).toEqual({
        columnId: 'c_title',
        width: 160,
      });
      // 没调过宽的列只写身份，默认宽留给类型和格式推导。
      expect(emittedLayouts[emittedLayouts.length - 1]?.[1]).toEqual({ columnId: 'c_rel' });
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('hides and restores visible columns without throwing on stale virtual column indices', async () => {
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(960);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(960);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: 960,
      height: 400,
      right: 960,
      bottom: 400,
      toJSON: () => ({}),
    });

    const source: BaseRowWindowSource = {
      groups: async () => ({
        groups: [{ key: null, count: 1 }],
        version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
      }),
      readWindow: async () => ({
        start: 0,
        rows: [{ rowId: 'r0', version: 1, cells: { c_title: '行一', c_num: 10, c_date: '2026-12-08' } }],
        nextCursor: null,
      }),
      count: async () => 1,
      locate: async () => 0,
      subscribe: () => () => {},
      writeCell: async () => ({ ok: true, result: { rowId: 'r0', columnId: 'c_title', version: 2 } }),
    };

    const visibleColumnsRef = ref<readonly BaseGridColumn[]>(COLUMNS);
    const tableRef = ref<BaseGridTableSource>({
      source,
      containerId: 'tbl_hide_shrink',
      columnIds: COLUMNS.map(c => c.id),
      sorts: [],
    });
    const runtimeErrors: unknown[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table: tableRef.value,
          columns: visibleColumnsRef.value,
        }),
    });
    app.config.errorHandler = err => {
      runtimeErrors.push(err);
    };

    try {
      app.mount(host);
      await flushUi();
      expect(host.querySelectorAll('.base-grid__header-cell[data-column-id]')).toHaveLength(
        COLUMNS.length
      );

      // 连续隐藏列（缩短 scrollableColumns），再恢复全部列：不得触发越界异常。
      visibleColumnsRef.value = COLUMNS.filter(col => col.id !== 'c_num');
      tableRef.value = { ...tableRef.value, columnIds: visibleColumnsRef.value.map(c => c.id) };
      await flushUi();
      expect(runtimeErrors).toEqual([]);
      expect(host.querySelector('.base-grid__header-cell[data-column-id="c_num"]')).toBeNull();
      expect(host.querySelectorAll('.base-grid__header-cell[data-column-id]')).toHaveLength(
        COLUMNS.length - 1
      );

      visibleColumnsRef.value = COLUMNS.slice(0, 2);
      tableRef.value = { ...tableRef.value, columnIds: visibleColumnsRef.value.map(c => c.id) };
      await flushUi();
      expect(runtimeErrors).toEqual([]);
      expect(host.querySelectorAll('.base-grid__header-cell[data-column-id]')).toHaveLength(2);

      visibleColumnsRef.value = COLUMNS;
      tableRef.value = { ...tableRef.value, columnIds: COLUMNS.map(c => c.id) };
      await flushUi();
      expect(runtimeErrors).toEqual([]);
      expect(host.querySelectorAll('.base-grid__header-cell[data-column-id]')).toHaveLength(
        COLUMNS.length
      );
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});
