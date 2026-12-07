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
      options: [{ id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' }],
    },
    { id: 'c_multi', label: '标签', type: 'multi_select', width: 140 },
    { id: 'c_rel', label: '关联', type: 'relation', width: 160 },
    { id: 'c_img', label: '图片', type: 'image', width: 120 },
    { id: 'c_actor', label: '交给谁', type: 'assignee', width: 120 },
    { id: 'c_sched', label: '周期', type: 'recurrence', width: 140 },
  ];

  it('emits nested 1-level filter updates, caps sorts at 3, excludes un-groupable structured columns, and dispatches find events', async () => {
    const filterRef = ref<BaseFilter>({ kind: 'all', terms: [] });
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

      // 1. 筛选：添加根条件 + 添加一层嵌套条件组（嵌套组内不能再添组）。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]')?.click();
      await nextTick();
      document.querySelector<HTMLButtonElement>('[data-filter-add-condition="true"]')?.click();
      await nextTick();
      document.querySelector<HTMLButtonElement>('[data-filter-add-group="true"]')?.click();
      await nextTick();
      expect(filterRef.value.terms).toHaveLength(2);
      expect('terms' in filterRef.value.terms[1]).toBe(true);
      expect(document.querySelectorAll('[data-filter-nested-group="true"]')).toHaveLength(1);
      expect(
        document.querySelector('[data-filter-nested-group="true"] [data-filter-add-group="true"]')
      ).toBeNull();
      // 确认所有 CustomSelect 触发器都正确渲染选项文本（使用 option.text）。
      const filterSelectTexts = Array.from(
        document.querySelectorAll('[data-toolbar-popover="filter"] .selected-value')
      ).map(el => el.textContent?.trim());
      expect(filterSelectTexts.every(text => Boolean(text && text.length > 0))).toBe(true);
      expect(filterSelectTexts).toContain('标题');
      expect(filterSelectTexts).toContain('包含');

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

      // 3. 分组：4 种结构化列绝不出现在分组列表里，multi_select 与 status 正常出现。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="group"]')?.click();
      await nextTick();
      const groupOptionIds = Array.from(document.querySelectorAll('[data-group-option]')).map(el =>
        el.getAttribute('data-group-option')
      );
      expect(groupOptionIds).toContain('c_status');
      expect(groupOptionIds).toContain('c_multi');
      expect(groupOptionIds).not.toContain('c_rel');
      expect(groupOptionIds).not.toContain('c_img');
      expect(groupOptionIds).not.toContain('c_actor');
      expect(groupOptionIds).not.toContain('c_sched');

      document.querySelector<HTMLElement>('[data-group-option="c_status"]')?.click();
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
