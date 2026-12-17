// @vitest-environment jsdom
import type { BaseFilter, BaseSort, BaseView, BaseViewOrder } from '@plugin/base/shared';
import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { buildColumnMenuQueryActions } from '../functions/columnMenuOptions';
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

  it('renders unified B3 toolbar controls without permanent quick filter menus or chips, supports grouping/sorting/find and addRecord', async () => {
    const filterRef = ref<BaseFilter>({
      kind: 'all',
      terms: [{ kind: 'contains', fieldId: 'c_text', value: '关键帧' }],
    });
    const sortsRef = ref<readonly BaseSort[]>([]);
    const groupRef = ref<BaseView['group']>(null);
    const findOpenRef = ref(false);
    const findQueryRef = ref('');
    const findEvents: string[] = [];
    let addRecordCount = 0;

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: allColumns,
          visibleColumnIds: allColumns.map(col => col.id),
          showAddRecord: true,
          rowHeight: 36,
          filter: filterRef.value,
          sorts: sortsRef.value,
          group: groupRef.value,
          undoState: { canUndo: true, canRedo: false, busy: false },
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
          onAddRecord: () => {
            addRecordCount += 1;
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

      // 1. 不再渲染常驻逐字段 FilterMenu 或条件芯片；左侧顺序为 新增记录 ｜ 显示的列 · 筛选 · 分组 · 排序 · 行高 ｜ 撤销 · 重做 · 查找。
      expect(host.querySelector('[data-toolbar-filter-field]')).toBeNull();
      expect(host.querySelector('[data-toolbar-condition-chip]')).toBeNull();

      const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.base-grid-toolbar button'));
      expect(buttons.map(btn => btn.textContent?.trim() || btn.getAttribute('aria-label'))).toEqual([
        '新建记录',
        '显示的列',
        '筛选1',
        '分组',
        '排序',
        '行高',
        '撤销（⌘Z）',
        '重做（⇧⌘Z）',
        '查找',
      ]);

      // “新增记录”为中性 ToolbarButton，提示含 ⇧Enter，点击派发 addRecord。
      const addBtn = host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="add-record"]');
      expect(addBtn?.classList.contains('linnya-toolbar-button')).toBe(true);
      expect(addBtn?.getAttribute('aria-label')).toContain('⇧Enter');
      addBtn?.click();
      expect(addRecordCount).toBe(1);

      // 筛选生效态带 active 与数量角标。
      const filterBtn = host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]');
      expect(filterBtn?.classList.contains('linnya-toolbar-button--active')).toBe(true);
      expect(host.querySelector('[data-toolbar-badge="filter"]')?.textContent?.trim()).toBe('1');

      // 2. 排序：连续添加 3 个后按钮禁用，使用 ArrowSortIcon (both)，生效态带 active 与数量角标。
      const sortBtn = host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="sort"]');
      expect(sortBtn?.querySelector('[data-icon="arrow-sort"]')?.getAttribute('data-state')).toBe(
        'both'
      );
      sortBtn?.click();
      await nextTick();
      for (let i = 0; i < 4; i += 1) {
        document.querySelector<HTMLButtonElement>('[data-sort-add="true"]')?.click();
        await nextTick();
      }
      expect(sortsRef.value).toHaveLength(3);
      expect(sortsRef.value.map(s => s.columnId)).toEqual(['c_text', 'c_num', 'c_date']);
      // 每行方向的说法跟着该行的列类型走，与列头菜单的排序两项是同一套文字。
      const directionTexts = Array.from(
        document.querySelectorAll<HTMLElement>('[data-sort-column-id] .base-grid-toolbar__sort-dir')
      ).map(el => el.textContent?.trim());
      const menuSortLabels = sortsRef.value.map(sort => {
        const column = allColumns.find(col => col.id === sort.columnId)!;
        return buildColumnMenuQueryActions({ column }).find(item => item.id === 'sortAsc')?.label;
      });
      expect(directionTexts).toEqual(['A → Z', '1 → 9', '最早 → 最晚']);
      expect(directionTexts).toEqual(menuSortLabels);
      expect(document.querySelector<HTMLButtonElement>('[data-sort-add="true"]')?.disabled).toBe(
        true
      );
      expect(sortBtn?.classList.contains('linnya-toolbar-button--active')).toBe(true);
      expect(host.querySelector('[data-toolbar-badge="sort"]')?.textContent?.trim()).toBe('3');

      // 3. 分组 ToolbarMenuButton：使用 GroupListIcon，选中后点亮 active 且显示“分组：状态”。
      const groupTrigger = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-group-menu="true"] button'
      );
      expect(groupTrigger).not.toBeNull();
      expect(groupTrigger?.classList.contains('linnya-toolbar-button')).toBe(true);
      expect(groupTrigger?.querySelector('[data-icon="group-list"]')).not.toBeNull();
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
      // 分好组后同一个按钮改为打开分组面板。
      const groupedTrigger = host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="group"]');
      expect(groupedTrigger?.classList.contains('linnya-toolbar-button--active')).toBe(true);
      expect(groupedTrigger?.textContent?.trim()).toBe('分组：状态');

      // 4. 行高使用 LineSpacingIcon，文案固定为“行高”。
      const rowHeightBtn = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-row-height="true"] button'
      );
      expect(rowHeightBtn?.querySelector('[data-icon="line-spacing"]')).not.toBeNull();
      expect(rowHeightBtn?.textContent?.trim()).toBe('行高');

      // 5. 表内查找：打开、输入、显示命中计数、上一个/下一个、关闭。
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

  it('supports recurrence filter inside filter popover and recurrence sorting while keeping relation out of sort', async () => {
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

      // 1. 打开筛选弹层，添加周期列“已到期”条件。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]')?.click();
      await nextTick();
      const popover = document.querySelector<HTMLElement>('[data-toolbar-popover="filter"]');
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      const row0 = popover?.querySelector<HTMLElement>('[data-filter-row-index="0"]');
      await openSelectAndChoose(row0?.querySelector('[data-filter-row-field="true"]') ?? null, '周期');
      await openSelectAndChoose(row0?.querySelector('[data-filter-row-op="true"]') ?? null, '已到期');
      expect(filterRef.value.terms).toHaveLength(1);
      expect(filterRef.value.terms[0]).toMatchObject({ kind: 'due', fieldId: 'c_sched' });
      expect(host.querySelector('[data-toolbar-badge="filter"]')?.textContent?.trim()).toBe('1');

      // 2. 排序菜单包含“周期”，不包含“关联”或“标签”。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="sort"]')?.click();
      await nextTick();
      document.querySelector<HTMLButtonElement>('[data-sort-add="true"]')?.click();
      await nextTick();
      document
        .querySelector<HTMLElement>(
          '[data-toolbar-popover="sort"] .base-grid-toolbar__sort-col button, [data-toolbar-popover="sort"] .base-grid-toolbar__sort-col .select-trigger'
        )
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

  it('builds multi-column all/any filters in filter popover and clears them cleanly', async () => {
    const filterRef = ref<BaseFilter>({
      kind: 'all',
      terms: [{ kind: 'equals', fieldId: 'c_status', value: 'st_doing' }],
    });
    const host = document.createElement('div');
    document.body.appendChild(host);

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
      expect(host.querySelector('[data-toolbar-badge="filter"]')?.textContent?.trim()).toBe('1');

      // 1. 打开“筛选”面板，能看到已有状态条件。
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]')?.click();
      await nextTick();
      await nextTick();
      const popover = document.querySelector<HTMLElement>('[data-toolbar-popover="filter"]');
      expect(popover).not.toBeNull();
      expect(popover?.querySelectorAll('[data-filter-row-index]')).toHaveLength(1);

      // 2. 添加第 2 条条件：默认是标题列（text -> contains）。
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

      // 3. 添加第 3 条条件：金额介于合法区间。
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      const row2 = popover?.querySelector<HTMLElement>('[data-filter-row-index="2"]');
      await openSelectAndChoose(row2?.querySelector('[data-filter-row-field="true"]') ?? null, '金额');
      await openSelectAndChoose(row2?.querySelector('[data-filter-row-op="true"]') ?? null, '介于');
      const minInput = row2?.querySelector<HTMLInputElement>('input[data-filter-min-input="true"]');
      const maxInput = row2?.querySelector<HTMLInputElement>('input[data-filter-max-input="true"]');
      if (minInput && maxInput) {
        minInput.value = '100';
        minInput.dispatchEvent(new Event('input', { bubbles: true }));
        maxInput.value = '50';
        maxInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      expect(row2?.querySelector('[data-filter-row-hint="true"]')?.textContent).toContain('不可大于');
      expect(filterRef.value.terms).toHaveLength(2);

      if (maxInput) {
        maxInput.value = '500';
        maxInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      expect(filterRef.value.terms[2]).toEqual({
        kind: 'between',
        fieldId: 'c_num',
        min: 100,
        max: 500,
      });

      // 4. 添加图片列非空条件与关联列“分镜 01”。
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      const row3 = popover?.querySelector<HTMLElement>('[data-filter-row-index="3"]');
      await openSelectAndChoose(row3?.querySelector('[data-filter-row-field="true"]') ?? null, '图片');
      expect(filterRef.value.terms[3]).toEqual({ kind: 'not_empty', fieldId: 'c_img' });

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

      // 5. 切到“任一条件”后清空全部条件。
      await openSelectAndChoose(
        popover?.querySelector('[data-filter-match-select="true"]') ?? null,
        '任一条件'
      );
      expect(filterRef.value.kind).toBe('any');
      expect(filterRef.value.terms).toHaveLength(5);

      popover?.querySelector<HTMLButtonElement>('[data-filter-clear="true"]')?.click();
      await nextTick();
      expect(filterRef.value).toEqual({ kind: 'all', terms: [] });
      expect(host.querySelector('[data-toolbar-badge="filter"]')).toBeNull();
    } finally {
      app.unmount();
      host.remove();
    }
  });

  // 候选读取失败时，筛选框里要写出原因，不能说成“没有可选目标/负责人”。
  it('shows why relation and assignee candidates could not be loaded in the filter popover', async () => {
    const filterRef = ref<BaseFilter>({ kind: 'all', terms: [] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: allColumns,
          filter: filterRef.value,
          containerId: 'tbl_1',
          searchRelationTargets: async () => {
            throw new Error('目标表读取超时');
          },
          listAssigneeCandidates: async () => {
            throw new Error('成员列表不可用');
          },
          'onUpdate:filter': (next: BaseFilter) => {
            filterRef.value = next;
          },
        }),
    });
    try {
      app.mount(host);
      await nextTick();
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]')?.click();
      await nextTick();
      await nextTick();
      const popover = document.querySelector<HTMLElement>('[data-toolbar-popover="filter"]');
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      popover?.querySelector<HTMLButtonElement>('[data-filter-add="true"]')?.click();
      await nextTick();
      const relationRow = popover?.querySelector<HTMLElement>('[data-filter-row-index="0"]');
      const assigneeRow = popover?.querySelector<HTMLElement>('[data-filter-row-index="1"]');
      await openSelectAndChoose(
        relationRow?.querySelector('[data-filter-row-field="true"]') ?? null,
        '关联'
      );
      await openSelectAndChoose(
        assigneeRow?.querySelector('[data-filter-row-field="true"]') ?? null,
        '交给谁'
      );
      await new Promise(resolve => setTimeout(resolve, 20));
      await nextTick();

      const relationSelect = relationRow?.querySelector('[data-filter-relation-select="true"]');
      expect(relationSelect?.textContent).toContain('读取目标记录失败');
      expect(relationSelect?.textContent).toContain('目标表读取超时');
      const assigneeSelect = assigneeRow?.querySelector('[data-filter-assignee-select="true"]');
      expect(assigneeSelect?.textContent).toContain('读取人员失败');
      expect(assigneeSelect?.textContent).toContain('成员列表不可用');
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

  it('edits, displays, preserves, and clears relativeDates inside filter popover', async () => {
    const filterRef = ref<BaseFilter>({
      kind: 'all',
      terms: [],
      relativeDates: [{ fieldId: 'c_date', period: 'next_days', days: 7 }],
    });
    const host = document.createElement('div');
    document.body.appendChild(host);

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

      expect(host.querySelector('[data-toolbar-badge="filter"]')?.textContent?.trim()).toBe('1');
      expect(host.querySelector('[data-toolbar-condition-chip="true"]')).toBeNull();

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

      const row0 = popover?.querySelector<HTMLElement>('[data-filter-row-index="0"]');
      await openSelectAndChoose(row0?.querySelector('[data-filter-row-op="true"]') ?? null, '已逾期');
      expect(row0?.querySelector('[data-filter-relative-days="true"]')).toBeNull();
      expect(filterRef.value).toEqual({
        kind: 'all',
        terms: [],
        relativeDates: [{ fieldId: 'c_date', period: 'overdue' }],
      });

      popover?.querySelector<HTMLButtonElement>('[data-filter-clear="true"]')?.click();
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

  it('uses unified ToolbarButton / ToolbarMenuButton family and new icons with tooltips above headers', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns: [
            { id: 'c_title', label: '标题', type: 'text', width: 160 },
            { id: 'c_num', label: '金额', type: 'number', width: 120 },
          ],
          showAddRecord: true,
          visibleColumnIds: ['c_title', 'c_num'],
          rowHeight: 36,
          undoState: { canUndo: true, canRedo: false, busy: false },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      // 所有文字标签都挂统一类名，窄宽容器查询时全部收起只留图标。
      for (const trigger of ['add-record', 'columns', 'filter', 'sort', 'find']) {
        const textSpan = host.querySelector<HTMLElement>(
          `[data-toolbar-trigger="${trigger}"] .base-grid-toolbar__btn-text`
        );
        expect(textSpan).not.toBeNull();
      }

      const rowHeightBtn = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-row-height="true"] button'
      );
      expect(rowHeightBtn).not.toBeNull();
      expect(rowHeightBtn!.classList.contains('linnya-toolbar-button')).toBe(true);
      expect(rowHeightBtn!.querySelector('[data-icon="line-spacing"]')).not.toBeNull();
      expect(rowHeightBtn!.querySelector('[data-icon="chevron"]')).toBeNull();
      expect(rowHeightBtn!.getAttribute('aria-label')).toContain('行高');

      const groupBtn = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-group-menu="true"] button'
      );
      expect(groupBtn).not.toBeNull();
      expect(groupBtn!.classList.contains('linnya-toolbar-button')).toBe(true);
      expect(groupBtn!.querySelector('[data-icon="group-list"]')).not.toBeNull();
      expect(groupBtn!.querySelector('[data-icon="chevron"]')).toBeNull();

      for (const trigger of ['add-record', 'columns', 'filter', 'sort', 'undo', 'redo', 'find']) {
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
