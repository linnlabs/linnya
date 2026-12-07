// @vitest-environment jsdom
import type { BaseFilter, BaseSort, BaseView, BaseViewOrder } from '@plugin/base/shared';
import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import BaseGridViewToolbar from './BaseGridViewToolbar.vue';

describe('BaseGridViewToolbar', () => {
  const allColumns: readonly BaseGridColumn[] = [
    { id: 'c_text', label: '标题', type: 'text', width: 160 },
    { id: 'c_num', label: '金额', type: 'number', width: 120 },
    { id: 'c_date', label: '日期', type: 'date', width: 120 },
    { id: 'c_chk', label: '审核', type: 'checkbox', width: 80 },
    {
      id: 'c_status',
      label: '状态',
      type: 'status',
      width: 120,
      options: [
        { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
        { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
      ],
    },
    {
      id: 'c_multi',
      label: '标签',
      type: 'multi_select',
      width: 140,
      options: [{ id: 'tg_a', name: '重点', color: 'orange' }],
    },
    { id: 'c_rel', label: '关联', type: 'relation', width: 160 },
    { id: 'c_img', label: '图片', type: 'image', width: 120 },
    { id: 'c_actor', label: '交给谁', type: 'assignee', width: 120 },
    { id: 'c_sched', label: '周期', type: 'recurrence', width: 140 },
  ];

  it('uses FilterMenu & FilterConditionChip for filtering/grouping, caps sorts at 3, and dispatches find events', async () => {
    const filterRef = ref<BaseFilter>({
      kind: 'all',
      terms: [{ kind: 'contains', fieldId: 'c_text', value: '关键帧' }],
    });
    const sortsRef = ref<readonly BaseSort[]>([]);
    const groupRef = ref<BaseView['group']>(null);
    const findOpenRef = ref(false);
    const findQueryRef = ref('');
    const findEvents: string[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: allColumns,
          filter: filterRef.value,
          sorts: sortsRef.value,
          group: groupRef.value,
          findState: {
            open: findOpenRef.value,
            query: findQueryRef.value,
            loading: false,
            matchCount: findQueryRef.value ? 5 : 0,
            hasMore: false,
            activeIndex: findQueryRef.value ? 1 : -1,
            activeFlatRowIndex: null,
            unavailable: false,
          },
          'onUpdate:filter': (next: BaseFilter) => {
            filterRef.value = next;
          },
          'onUpdate:order': (next: BaseViewOrder) => {
            sortsRef.value = next.sorts;
          },
          'onUpdate:group': (next: BaseView['group']) => {
            groupRef.value = next;
          },
          'onFind:open': () => {
            findOpenRef.value = true;
            findEvents.push('open');
          },
          'onFind:close': () => {
            findOpenRef.value = false;
            findEvents.push('close');
          },
          'onFind:query': (q: string) => {
            findQueryRef.value = q;
            findEvents.push(`query:${q}`);
          },
          'onFind:next': () => findEvents.push('next'),
          'onFind:prev': () => findEvents.push('prev'),
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      // 1. 离散列直接挂 @linnya/renderer-ui 的 FilterMenu；非菜单条件通过 FilterConditionChip 呈现且可清除。
      expect(host.querySelector('[data-toolbar-filter-field="c_status"]')).not.toBeNull();
      expect(host.querySelector('[data-toolbar-filter-field="c_chk"]')).not.toBeNull();
      expect(host.querySelector('[data-toolbar-filter-field="c_multi"]')).not.toBeNull();
      const chip = host.querySelector<HTMLElement>('[data-toolbar-condition-chip="true"]');
      expect(chip?.textContent).toContain('关键帧');

      // 打开状态列的 FilterMenu 并选中“进行中”，生成 equals 条件且不丢已有文本条件。
      const statusTrigger = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-filter-field="c_status"] .linnya-ui-filter-menu__trigger'
      );
      statusTrigger?.click();
      await nextTick();
      const doingOption = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        el => el.textContent?.includes('进行中')
      );
      expect(doingOption).not.toBeUndefined();
      doingOption?.click();
      await nextTick();
      expect(filterRef.value.terms).toEqual([
        { kind: 'contains', fieldId: 'c_text', value: '关键帧' },
        { kind: 'equals', fieldId: 'c_status', value: 'st_doing' },
      ]);
      expect(
        host.querySelector('[data-toolbar-filter-field="c_status"] .linnya-ui-filter-menu__text')
          ?.textContent
      ).toContain('状态：进行中');

      // 点 FilterConditionChip 清除按钮移除外部条件，状态筛选保留。
      chip?.querySelector<HTMLButtonElement>('.linnya-ui-filter-menu__clear')?.click();
      await nextTick();
      expect(filterRef.value.terms).toEqual([
        { kind: 'equals', fieldId: 'c_status', value: 'st_doing' },
      ]);
      expect(host.querySelector('[data-toolbar-condition-chip="true"]')).toBeNull();

      // 2. 排序：连续添加 3 个后按钮禁用，且不把 multi_select / 结构化列纳入排序。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="sort"]')?.click();
      await nextTick();
      for (let i = 0; i < 4; i += 1) {
        document.querySelector<HTMLButtonElement>('[data-sort-add="true"]')?.click();
        await nextTick();
      }
      expect(sortsRef.value).toHaveLength(3);
      expect(sortsRef.value.map(s => s.columnId)).toEqual(['c_text', 'c_num', 'c_date']);
      expect(document.querySelector<HTMLButtonElement>('[data-sort-add="true"]')?.disabled).toBe(
        true
      );
      const sortSelectTexts = Array.from(
        document.querySelectorAll('[data-toolbar-popover="sort"] .selected-value')
      ).map(el => el.textContent?.trim());
      expect(sortSelectTexts).toContain('标题');
      expect(sortSelectTexts).toContain('升序');

      // 3. 分组 FilterMenu：4 种结构化列绝不出现在选项里，status / multi_select 可选。
      const groupTrigger = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-group-menu="true"] .linnya-ui-filter-menu__trigger'
      );
      groupTrigger?.click();
      await nextTick();
      const groupOptionTexts = Array.from(
        document.querySelectorAll<HTMLElement>('.linnya-ui-filter-menu__options [role="menuitem"]')
      ).map(el => el.textContent?.trim() ?? '');
      expect(groupOptionTexts.some(t => t.includes('状态'))).toBe(true);
      expect(groupOptionTexts.some(t => t.includes('标签'))).toBe(true);
      expect(groupOptionTexts.some(t => t.includes('关联'))).toBe(false);
      expect(groupOptionTexts.some(t => t.includes('图片'))).toBe(false);
      expect(groupOptionTexts.some(t => t.includes('交给谁'))).toBe(false);
      expect(groupOptionTexts.some(t => t.includes('周期'))).toBe(false);

      const statusGroupItem = Array.from(
        document.querySelectorAll<HTMLElement>('.linnya-ui-filter-menu__options [role="menuitem"]')
      ).find(el => el.textContent?.trim() === '状态');
      statusGroupItem?.click();
      await nextTick();
      expect(groupRef.value).toEqual({ columnId: 'c_status' });

      // 4. 表内查找：打开、输入、显示命中计数、上一个/下一个、关闭。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="find"]')?.click();
      await nextTick();
      const findInput = host.querySelector<HTMLInputElement>('input[data-toolbar-find-input="true"]');
      expect(findInput).not.toBeNull();
      if (findInput) {
        findInput.value = '大纲';
        findInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      expect(host.querySelector('[data-toolbar-find-counter="true"]')?.textContent?.trim()).toBe(
        '2 / 5'
      );
      host.querySelector<HTMLButtonElement>('[data-toolbar-find-next="true"]')?.click();
      host.querySelector<HTMLButtonElement>('[data-toolbar-find-prev="true"]')?.click();
      host.querySelector<HTMLButtonElement>('[data-toolbar-find-close="true"]')?.click();
      await nextTick();
      expect(findEvents).toEqual(['open', 'query:大纲', 'next', 'prev', 'close']);
    } finally {
      app.unmount();
      host.remove();
    }
  });
});
