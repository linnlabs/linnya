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

      // 3. 分组 ToolbarMenuButton：按共享能力包含关系列、排除图片/执行者/周期，status / multi_select 可选。
      const groupTrigger = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-group-menu="true"] button'
      );
      expect(groupTrigger).not.toBeNull();
      expect(groupTrigger?.classList.contains('linnya-toolbar-button')).toBe(true);
      expect(groupTrigger?.querySelector('[data-icon="bullet-list"]')).not.toBeNull();
      groupTrigger?.click();
      await nextTick();
      const groupMenuPanelId = groupTrigger?.getAttribute('aria-controls');
      const groupMenuPanel = groupMenuPanelId ? document.getElementById(groupMenuPanelId) : document;
      const groupOptionTexts = Array.from(
        (groupMenuPanel ?? document).querySelectorAll<HTMLElement>('[role="menuitem"]')
      ).map(el => el.textContent?.trim() ?? '');
      expect(groupOptionTexts.some(t => t.includes('状态'))).toBe(true);
      expect(groupOptionTexts.some(t => t.includes('标签'))).toBe(true);
      expect(groupOptionTexts.some(t => t.includes('关联'))).toBe(true);
      expect(groupOptionTexts.some(t => t.includes('图片'))).toBe(false);
      expect(groupOptionTexts.some(t => t.includes('交给谁'))).toBe(false);
      expect(groupOptionTexts.some(t => t.includes('周期'))).toBe(false);

      const statusGroupItem = Array.from(
        (groupMenuPanel ?? document).querySelectorAll<HTMLElement>('[role="menuitem"]')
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

  it('supports recurrence filter (due without input, lt/gt via datetime picker -> Unix ms) and recurrence sorting while keeping relation out of sort', async () => {
    const filterRef = ref<BaseFilter>({ kind: 'all', terms: [] });
    const sortsRef = ref<readonly BaseSort[]>([]);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: allColumns,
          filter: filterRef.value,
          sorts: sortsRef.value,
          'onUpdate:filter': (next: BaseFilter) => {
            filterRef.value = next;
          },
          'onUpdate:order': (next: BaseViewOrder) => {
            sortsRef.value = next.sorts;
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      // 1. 周期列筛选菜单出现全部 5 种能力：为空、不为空、早于、晚于、已到期。
      const schedTrigger = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-filter-field="c_sched"] .linnya-ui-filter-menu__trigger'
      );
      expect(schedTrigger).not.toBeNull();
      schedTrigger?.click();
      await nextTick();

      const items = Array.from(
        document.querySelectorAll<HTMLElement>('.linnya-ui-filter-menu__options [role="menuitem"]')
      );
      expect(items.map(el => el.textContent?.trim())).toEqual([
        '全部',
        '为空',
        '不为空',
        '早于',
        '晚于',
        '已到期',
      ]);

      // 点“已到期”无需填值，直接生成 due 条件。
      items.find(el => el.textContent?.trim() === '已到期')?.click();
      await nextTick();
      expect(filterRef.value.terms).toHaveLength(1);
      expect(filterRef.value.terms[0]).toMatchObject({ kind: 'due', fieldId: 'c_sched' });
      expect(
        host.querySelector('[data-toolbar-filter-field="c_sched"] .linnya-ui-filter-menu__text')
          ?.textContent
      ).toContain('周期：已到期');

      // 点“早于”弹出日期时间选择浮层，输入时刻并确认，输出 Unix 毫秒。
      schedTrigger?.click();
      await nextTick();
      const beforeItem = Array.from(
        document.querySelectorAll<HTMLElement>('.linnya-ui-filter-menu__options [role="menuitem"]')
      ).find(el => el.textContent?.trim() === '早于');
      beforeItem?.click();
      await nextTick();

      const dtPopover = document.querySelector<HTMLElement>(
        '[data-toolbar-popover="recurrence-datetime"]'
      );
      expect(dtPopover).not.toBeNull();
      const dtInput = dtPopover?.querySelector<HTMLInputElement>(
        'input[data-toolbar-datetime-input="true"]'
      );
      expect(dtInput).not.toBeNull();
      if (dtInput) {
        dtInput.value = '2026-12-20 09:30';
        dtInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      dtPopover?.querySelector<HTMLButtonElement>('[data-toolbar-datetime-confirm="true"]')?.click();
      await nextTick();

      const expectedMs = new Date(2026, 11, 20, 9, 30, 0, 0).getTime();
      expect(filterRef.value.terms).toEqual([
        { kind: 'lt', fieldId: 'c_sched', value: expectedMs },
      ]);
      expect(
        host.querySelector('[data-toolbar-filter-field="c_sched"] .linnya-ui-filter-menu__text')
          ?.textContent
      ).toContain('周期：早于 2026-12-20 09:30');

      // 2. 排序菜单包含“周期”，不包含“关联”或“标签”。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="sort"]')?.click();
      await nextTick();
      document.querySelector<HTMLButtonElement>('[data-sort-add="true"]')?.click();
      await nextTick();
      document
        .querySelector<HTMLElement>('[data-toolbar-popover="sort"] .base-grid-toolbar__sort-col button, [data-toolbar-popover="sort"] .base-grid-toolbar__sort-col .select-trigger')
        ?.click();
      await nextTick();
      const sortOptionTexts = Array.from(
        document.querySelectorAll<HTMLElement>('[role="option"], [role="menuitem"]')
      ).map(el => el.textContent?.trim() ?? '');
      expect(sortOptionTexts.some(t => t === '周期')).toBe(true);
      expect(sortOptionTexts.some(t => t === '关联')).toBe(false);
      expect(sortOptionTexts.some(t => t === '标签')).toBe(false);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('builds multi-column all/any filters in filter popover and coexists with quick FilterMenu dropdowns', async () => {
    const filterRef = ref<BaseFilter>({ kind: 'all', terms: [] });
    const host = document.createElement('div');
    document.body.appendChild(host);

    const openSelectAndChoose = async (triggerContainer: Element | null, label: string) => {
      const trigger = triggerContainer?.querySelector<HTMLElement>(
        'button, .select-trigger, [role="combobox"]'
      );
      expect(trigger).not.toBeNull();
      trigger?.click();
      await nextTick();
      const panelId = trigger?.getAttribute('aria-controls');
      const panel = panelId ? document.getElementById(panelId) : document;
      const option = Array.from(
        (panel ?? document).querySelectorAll<HTMLElement>('[role="option"]')
      ).find(el => el.textContent?.trim() === label);
      expect(option, `missing option "${label}"`).not.toBeUndefined();
      option?.click();
      await nextTick();
    };

    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: allColumns,
          filter: filterRef.value,
          containerId: 'tbl_1',
          searchRelationTargets: async () => [
            { kind: 'record' as const, id: 'rec_1', title: '分镜 01' },
            { kind: 'document' as const, id: 'doc_2', title: '脚本文档' },
          ],
          listAssigneeCandidates: async () => [
            { actor: { kind: 'user' as const, id: 'local' }, label: '我' },
            { actor: { kind: 'agent' as const, id: 'agent_1' }, label: '审稿助手' },
          ],
          'onUpdate:filter': (next: BaseFilter) => {
            filterRef.value = next;
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      // 1. 先通过快捷 FilterMenu 选中状态=进行中。
      const statusTrigger = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-filter-field="c_status"] .linnya-ui-filter-menu__trigger'
      );
      statusTrigger?.click();
      await nextTick();
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find(el => el.textContent?.includes('进行中'))
        ?.click();
      await nextTick();
      expect(filterRef.value).toEqual({
        kind: 'all',
        terms: [{ kind: 'equals', fieldId: 'c_status', value: 'st_doing' }],
      });
      expect(host.querySelector('[data-toolbar-badge="filter"]')?.textContent?.trim()).toBe('1');

      // 2. 打开“筛选”面板，能看到已有状态条件。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]')?.click();
      await nextTick();
      await nextTick();
      const popover = document.querySelector<HTMLElement>('[data-toolbar-popover="filter"]');
      expect(popover).not.toBeNull();
      expect(popover?.querySelectorAll('[data-filter-row-index]')).toHaveLength(1);

      // 3. 添加第 2 条条件：默认是标题列（text -> contains），输入文本后即写入 filter 并以 chip 共存。
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      const row1 = popover?.querySelector<HTMLElement>('[data-filter-row-index="1"]');
      const textInput = row1?.querySelector<HTMLInputElement>('input[data-filter-value-input="true"]');
      expect(textInput).not.toBeNull();
      if (textInput) {
        textInput.value = '开场';
        textInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      expect(filterRef.value.terms).toEqual([
        { kind: 'equals', fieldId: 'c_status', value: 'st_doing' },
        { kind: 'contains', fieldId: 'c_text', value: '开场' },
      ]);
      expect(host.querySelector('[data-toolbar-badge="filter"]')?.textContent?.trim()).toBe('2');

      // 4. 添加第 3 条条件：切到金额列 -> 介于 -> 输入合法区间。
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      const row2 = popover?.querySelector<HTMLElement>('[data-filter-row-index="2"]');
      await openSelectAndChoose(row2?.querySelector('[data-filter-row-field="true"]') ?? null, '金额');
      await openSelectAndChoose(row2?.querySelector('[data-filter-row-op="true"]') ?? null, '介于');
      const minInput = row2?.querySelector<HTMLInputElement>('input[data-filter-min-input="true"]');
      const maxInput = row2?.querySelector<HTMLInputElement>('input[data-filter-max-input="true"]');
      expect(minInput).not.toBeNull();
      expect(maxInput).not.toBeNull();
      if (minInput && maxInput) {
        minInput.value = '100';
        minInput.dispatchEvent(new Event('input', { bubbles: true }));
        maxInput.value = '50';
        maxInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      // 非法区间（100 > 50）显示提示且不写入非法条件。
      expect(row2?.querySelector('[data-filter-row-hint="true"]')?.textContent).toContain('不能大于');
      expect(filterRef.value.terms).toHaveLength(2);

      if (maxInput) {
        maxInput.value = '500';
        maxInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      expect(row2?.querySelector('[data-filter-row-hint="true"]')).toBeNull();
      expect(filterRef.value.terms[2]).toEqual({
        kind: 'between',
        fieldId: 'c_num',
        min: 100,
        max: 500,
      });

      // 5. 添加第 4 条条件：切到图片列，仅提供空值比较符且立即生效。
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      const row3 = popover?.querySelector<HTMLElement>('[data-filter-row-index="3"]');
      await openSelectAndChoose(row3?.querySelector('[data-filter-row-field="true"]') ?? null, '图片');
      expect(filterRef.value.terms[3]).toEqual({ kind: 'not_empty', fieldId: 'c_img' });

      // 6. 添加第 5 条条件：切到关联列，从候选中选择“分镜 01”。
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      const row4 = popover?.querySelector<HTMLElement>('[data-filter-row-index="4"]');
      await openSelectAndChoose(row4?.querySelector('[data-filter-row-field="true"]') ?? null, '关联');
      await nextTick();
      await nextTick();
      await openSelectAndChoose(
        row4?.querySelector('[data-filter-relation-select="true"]') ?? null,
        '分镜 01'
      );
      expect(filterRef.value.terms[4]).toEqual({
        kind: 'references',
        fieldId: 'c_rel',
        target: { kind: 'record', id: 'rec_1' },
      });

      // 7. 切到“任一满足”。
      await openSelectAndChoose(
        popover?.querySelector('[data-filter-match-select="true"]') ?? null,
        '任一条件'
      );
      expect(filterRef.value.kind).toBe('any');
      expect(filterRef.value.terms).toHaveLength(5);

      // 8. 清空全部条件，快捷下拉回到“状态”未激活态。
      popover?.querySelector<HTMLButtonElement>('[data-filter-clear="true"]')?.click();
      await nextTick();
      expect(filterRef.value).toEqual({ kind: 'all', terms: [] });
      expect(host.querySelector('[data-toolbar-badge="filter"]')).toBeNull();
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('preserves incomplete draft rows when host echoes filter with reordered JSON keys', async () => {
    const filterRef = ref<BaseFilter>({
      kind: 'all',
      terms: [{ fieldId: 'c_text', value: '发布', kind: 'contains' }],
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: allColumns,
          filter: filterRef.value,
          'onUpdate:filter': (next: BaseFilter) => {
            // 模拟后端 schema 重排键序后异步回流。
            filterRef.value = {
              terms: next.terms.map(term =>
                'value' in term
                  ? ({ fieldId: term.fieldId, value: term.value, kind: term.kind } as typeof term)
                  : term
              ),
              kind: next.kind,
            };
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]')?.click();
      await nextTick();

      const popover = document.querySelector<HTMLElement>('[data-toolbar-popover="filter"]');
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      expect(popover?.querySelectorAll('[data-filter-row-index]')).toHaveLength(2);

      // 模拟宿主异步回流键序重排的同一条件，未填完的第 2 行草稿不得被清空。
      filterRef.value = {
        terms: [{ fieldId: 'c_text', value: '发布', kind: 'contains' }],
        kind: 'all',
      };
      await nextTick();
      expect(popover?.querySelectorAll('[data-filter-row-index]')).toHaveLength(2);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('edits, displays, preserves, and clears relativeDates for date and datetime columns', async () => {
    const filterRef = ref<BaseFilter>({
      kind: 'all',
      terms: [],
      relativeDates: [{ fieldId: 'c_date', period: 'next_days', days: 7 }],
    });
    const host = document.createElement('div');
    document.body.appendChild(host);

    const openSelectAndChoose = async (triggerContainer: Element | null, label: string) => {
      const trigger = triggerContainer?.querySelector<HTMLElement>(
        'button, .select-trigger, [role="combobox"]'
      );
      expect(trigger).not.toBeNull();
      trigger?.click();
      await nextTick();
      const panelId = trigger?.getAttribute('aria-controls');
      const panel = panelId ? document.getElementById(panelId) : document;
      const option = Array.from(
        (panel ?? document).querySelectorAll<HTMLElement>('[role="option"]')
      ).find(el => el.textContent?.trim() === label);
      expect(option, `missing option "${label}"`).not.toBeUndefined();
      option?.click();
      await nextTick();
    };

    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: allColumns,
          filter: filterRef.value,
          'onUpdate:filter': (next: BaseFilter) => {
            filterRef.value = next;
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      // 1. 已有相对日期条件在工具行摘要芯片和角标计数中正确呈现。
      expect(host.querySelector('[data-toolbar-badge="filter"]')?.textContent?.trim()).toBe('1');
      expect(host.querySelector('[data-toolbar-condition-chip="true"]')?.textContent).toContain(
        '日期 未来 7 天内'
      );

      // 2. 打开筛选面板能回显已有相对日期行且可修改天数。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]')?.click();
      await nextTick();
      const popover = document.querySelector<HTMLElement>('[data-toolbar-popover="filter"]');
      expect(popover?.querySelectorAll('[data-filter-row-index]')).toHaveLength(1);
      const daysInput = popover?.querySelector<HTMLInputElement>('input[data-filter-relative-days="true"]');
      expect(daysInput?.value).toBe('7');
      if (daysInput) {
        daysInput.value = '14';
        daysInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      expect(filterRef.value).toEqual({
        kind: 'all',
        terms: [],
        relativeDates: [{ fieldId: 'c_date', period: 'next_days', days: 14 }],
      });
      expect(host.querySelector('[data-toolbar-condition-chip="true"]')?.textContent).toContain(
        '日期 未来 14 天内'
      );

      // 3. 切到不带天数的“已过期”，隐藏天数输入且不输出 days 字段。
      const row0 = popover?.querySelector<HTMLElement>('[data-filter-row-index="0"]');
      await openSelectAndChoose(row0?.querySelector('[data-filter-row-op="true"]') ?? null, '已过期');
      expect(row0?.querySelector('[data-filter-relative-days="true"]')).toBeNull();
      expect(filterRef.value).toEqual({
        kind: 'all',
        terms: [],
        relativeDates: [{ fieldId: 'c_date', period: 'overdue' }],
      });
      expect(host.querySelector('[data-toolbar-condition-chip="true"]')?.textContent).toContain(
        '日期 已过期'
      );

      // 4. 点芯片清除后显式输出 relativeDates: []。
      host
        .querySelector<HTMLButtonElement>('[data-toolbar-condition-chip="true"] button')
        ?.click();
      await nextTick();
      expect(filterRef.value).toEqual({
        kind: 'all',
        terms: [],
        relativeDates: [],
      });
      expect(host.querySelector('[data-toolbar-badge="filter"]')).toBeNull();
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('displays human-readable relation target titles and assignee names in collapsed filter chips', async () => {
    const filterRef = ref<BaseFilter>({
      kind: 'all',
      terms: [
        { kind: 'references', fieldId: 'c_rel', target: { kind: 'record', id: 'uuid-record-001' } },
        { kind: 'actor_is', fieldId: 'c_actor', actor: { kind: 'user', id: 'local' } },
        { kind: 'actor_is', fieldId: 'c_actor', actor: { kind: 'agent', id: 'agent_reviewer' } },
      ],
    });
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: allColumns,
          filter: filterRef.value,
          containerId: 'tbl_readable',
          searchRelationTargets: async () => [
            { kind: 'record' as const, id: 'uuid-record-001', title: '深空工坊' },
          ],
          listAssigneeCandidates: async () => [
            { actor: { kind: 'user' as const, id: 'local' }, label: '我（当前用户）' },
            { actor: { kind: 'agent' as const, id: 'agent_reviewer' }, label: '审校 Agent' },
          ],
        }),
    });

    try {
      app.mount(host);
      await nextTick();
      await Promise.resolve();
      await nextTick();

      const chipTexts = Array.from(
        host.querySelectorAll<HTMLElement>('[data-toolbar-condition-chip="true"]')
      ).map(el => el.textContent?.trim() ?? '');

      expect(chipTexts).toEqual([
        expect.stringContaining('深空工坊'),
        expect.stringContaining('我（当前用户）'),
        expect.stringContaining('审校 Agent'),
      ]);
      expect(chipTexts.join(' ')).not.toContain('uuid-record-001');
      expect(chipTexts.join(' ')).not.toContain('local');
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('suppresses redundant row-height tooltip and places toolbar tooltips above headers', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: [
            { id: 'c_title', label: '标题', type: 'text', width: 160 },
            { id: 'c_num', label: '金额', type: 'number', width: 120 },
          ],
          visibleColumnIds: ['c_title', 'c_num'],
          rowHeight: 36,
          undoState: { canUndo: true, canRedo: false, busy: false },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      // 带图标的工具条按钮在窄栏下经容器查询收起文字，避免“筛选”等文字被裁成半字。
      for (const trigger of ['filter', 'sort', 'columns', 'find']) {
        const textSpan = host.querySelector<HTMLElement>(
          `[data-toolbar-trigger="${trigger}"] .base-grid-toolbar__btn-text`
        );
        expect(textSpan?.classList.contains('base-grid-toolbar__btn-text--compact-hide')).toBe(true);
      }

      // 行高与分组按钮使用 ToolbarMenuButton 并各自带有图标，去掉多余的下方悬浮提示避免遮挡列头。
      const rowHeightBtn = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-row-height="true"] button'
      );
      expect(rowHeightBtn).not.toBeNull();
      expect(rowHeightBtn!.classList.contains('linnya-toolbar-button')).toBe(true);
      expect(rowHeightBtn!.querySelector('[data-icon="distribute"]')).not.toBeNull();
      expect(rowHeightBtn!.getAttribute('data-linnya-tooltip')).toBe('');
      expect(rowHeightBtn!.getAttribute('aria-label')).toBeTruthy();

      const groupBtn = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-group-menu="true"] button'
      );
      expect(groupBtn).not.toBeNull();
      expect(groupBtn!.classList.contains('linnya-toolbar-button')).toBe(true);
      expect(groupBtn!.querySelector('[data-icon="bullet-list"]')).not.toBeNull();
      expect(groupBtn!.getAttribute('data-linnya-tooltip')).toBe('');

      // 其他工具条图标按钮统一为 ToolbarButton，提示放到上方。
      for (const trigger of ['filter', 'sort', 'columns', 'undo', 'redo', 'find']) {
        const el = host.querySelector<HTMLElement>(`[data-toolbar-trigger="${trigger}"]`);
        expect(el).not.toBeNull();
        expect(el!.classList.contains('linnya-toolbar-button')).toBe(true);
        expect(el!.getAttribute('data-linnya-tooltip-placement')).toBe('top');
      }
    } finally {
      app.unmount();
      host.remove();
    }
  });
});
