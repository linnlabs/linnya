// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import type { BaseTaskColumnType } from '@plugin/base/shared';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import { BASE_GRID_ROW_NUMBER_COLUMN_WIDTH } from '../functions/columnLayout';
import BaseGrid from './BaseGrid.vue';
import BaseGridNewColumnPopover, {
  type BaseGridNewColumnSubmitPayload,
} from './BaseGridNewColumnPopover.vue';

function provideTestLocalization(app: ReturnType<typeof createApp>): void {
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key: string, fallback: string) => fallback,
  });
}

function columnTypeTrigger(scope: ParentNode): HTMLButtonElement {
  const trigger = scope.querySelector<HTMLButtonElement>('button[aria-label="列类型"]');
  if (!trigger) throw new Error('未找到列类型选择框');
  return trigger;
}

/** 退场中的下拉表面会被设为 inert，点它不会选中任何项。 */
function isInteractive(element: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.inert) return false;
  }
  return true;
}

/**
 * 列类型菜单经 portal 挂到 body，等它真正出现再取。
 * 上一次选完的菜单要等动画帧才退场完毕，负载高时第二次打开那一刻页面上可能只剩这个旧菜单，
 * 所以只取可交互的那个，否则会点在旧菜单上、选择不生效。
 */
function openTypeMenu(): Promise<HTMLElement> {
  return vi.waitFor(() => {
    const menu = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="列类型"]')
    ).find(isInteractive);
    if (!menu) throw new Error('列类型菜单未打开');
    return menu;
  });
}

async function pickColumnType(scope: ParentNode, typeLabel: string): Promise<void> {
  columnTypeTrigger(scope).click();
  const menu = await openTypeMenu();
  const option = Array.from(menu.querySelectorAll<HTMLElement>('[role="option"]')).find(
    item => item.textContent?.trim() === typeLabel
  );
  if (!option) throw new Error(`未找到列类型：${typeLabel}`);
  option.click();
  // 下拉收起后才回写选中值，等触发器换成新类型再继续。
  await vi.waitFor(() => expect(columnTypeTrigger(scope).textContent).toContain(typeLabel));
  await nextTick();
}


// 列类型下拉打开时会把高亮项滚到可见，jsdom 不实现滚动；这里只验证选择与焦点。
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});
describe('BaseGridNewColumnPopover (type menu & placement)', () => {
  it('picks the column type from the grouped menu, Escape closes only the menu, and submits options with placement', async () => {
    const host = document.createElement('div');
    const anchor = document.createElement('button');
    anchor.type = 'button';
    anchor.textContent = '+';
    host.appendChild(anchor);
    const mountRoot = document.createElement('div');
    host.appendChild(mountRoot);
    document.body.appendChild(host);

    const visible = ref(true);
    const submitted: BaseGridNewColumnSubmitPayload[] = [];

    const app = createApp({
      setup() {
        return () =>
          h(BaseGridNewColumnPopover, {
            visible: visible.value,
            anchorEl: anchor,
            placement: { anchorColumnId: 'c_due', anchorColumnLabel: '截稿', side: 'left' },
            onClose: () => {
              visible.value = false;
            },
            onSubmit: payload => {
              submitted.push(payload);
            },
          });
      },
    });
    provideTestLocalization(app);

    try {
      app.mount(mountRoot);
      await nextTick();
      await nextTick();

      const popover = document.body.querySelector<HTMLElement>('[data-new-column-popover="true"]');
      expect(popover).not.toBeNull();
      expect(popover!.querySelector('[data-new-col-insert-hint="true"]')?.textContent?.trim()).toBe(
        '插入到“截稿”左侧'
      );

      // 填写列名
      const nameInput = popover!.querySelector<HTMLInputElement>(
        '[data-create-col-name="true"] input, input[data-create-col-name="true"]'
      )!;
      nameInput.value = '发布渠道';
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();

      // 列类型用标准下拉菜单：按 基础 / 选项 / 关联 / 自动 / 任务 分组，每项带类型图标，当前类型标为选中
      const typeTrigger = columnTypeTrigger(popover!);
      typeTrigger.click();
      const typeMenu = await openTypeMenu();
      const groupTitles = Array.from(
        typeMenu.querySelectorAll<HTMLElement>('[role="presentation"]')
      ).map(el => el.textContent?.trim());
      expect(groupTitles).toEqual(['基础', '选项', '关联', '自动', '系统', '任务']);
      const textOption = Array.from(typeMenu.querySelectorAll<HTMLElement>('[role="option"]')).find(
        item => item.textContent?.trim() === '文字'
      )!;
      expect(textOption.getAttribute('aria-selected')).toBe('true');
      expect(textOption.querySelector('svg')).not.toBeNull();

      // 开着菜单按 Esc 只收起菜单，新建列弹层保留
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
      await vi.waitFor(() =>
        expect(document.body.querySelector('[role="listbox"][aria-label="列类型"]')).toBeNull()
      );
      expect(visible.value).toBe(true);

      // 菜单顶部可以搜索：英文名也能命中，回车选中第一个命中项
      typeTrigger.click();
      const searchMenu = await openTypeMenu();
      const typeSearch = document.body.querySelector<HTMLInputElement>('input[placeholder="搜索列类型"]')!;
      expect(document.activeElement).toBe(typeSearch);
      // 单个字母只按看得见的中文名和它的拼音命中：Number、Checkbox 里的 b 不能带出“数字”“复选框”
      typeSearch.value = 'b';
      typeSearch.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      expect(
        Array.from(searchMenu.querySelectorAll<HTMLElement>('[role="option"]')).map(item => item.textContent?.trim())
      ).toEqual(['货币', '百分比', '自动编号']);
      typeSearch.value = 'select';
      typeSearch.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      expect(
        Array.from(searchMenu.querySelectorAll<HTMLElement>('[role="option"]')).map(item => item.textContent?.trim())
      ).toEqual(['单选', '多选']);
      typeSearch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(typeTrigger.textContent).toContain('单选'));
      await nextTick();
      expect(typeTrigger.querySelector('[data-column-type-icon="select"]')).not.toBeNull();

      // 切到“单选”后出现“选项（每行一个）”输入框；留空点击“创建列”报内联校验错不提交
      const submitBtn = popover!.querySelector<HTMLButtonElement>('[data-create-col-submit="true"]')!;
      expect(submitBtn.textContent?.trim()).toBe('创建列');
      const optionsTextarea = popover!.querySelector<HTMLTextAreaElement>(
        '[data-create-col-options="true"] textarea, textarea[data-create-col-options="true"]'
      );
      expect(optionsTextarea).not.toBeNull();
      submitBtn.click();
      await nextTick();
      expect(submitted).toHaveLength(0);
      expect(popover!.querySelector('[role="alert"]')?.textContent).toContain('至少填写一个');

      // 填写多行选项后点击“创建列”提交，options 不含 id（符合后端 strict schema）并携带 placement
      optionsTextarea!.value = '公众号\n小红书\n';
      optionsTextarea!.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      submitBtn.click();
      await nextTick();
      expect(submitted).toHaveLength(1);
      expect(submitted[0]).toMatchObject({
        name: '发布渠道',
        type: 'select',
        allowSimilar: false,
        placement: { anchorColumnId: 'c_due', side: 'left' },
      });
      expect(submitted[0]!.options?.map(o => o.name)).toEqual(['公众号', '小红书']);
      expect(submitted[0]!.options?.every(o => !('id' in o))).toBe(true);

      // 再按 Escape 关闭弹层并归还焦点给触发锚点
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      await nextTick();
      expect(visible.value).toBe(false);
      expect(document.activeElement).toBe(anchor);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('renders multiple frozen leading columns with cumulative sticky offsets and frozen-last boundary', async () => {
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360),
    ];

    const fixture = createDevGridFixture({ rows: 3, columns: 5, delayMs: 0 });
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      { id: 'c1', label: '进度', type: 'text', width: 130 },
      { id: 'c2', label: '字数', type: 'number', width: 120 },
      { id: 'c3', label: '截稿', type: 'date', width: 140 },
      { id: 'c4', label: '备注', type: 'text', width: 160 },
    ];
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const frozenCount = ref(2);
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table,
          columns,
          frozenColumnCount: frozenCount.value,
        }),
    });
    provideTestLocalization(app);

    try {
      app.mount(host);
      await vi.waitFor(() => {
        expect(host.querySelectorAll('.base-grid__row[data-row-id]')).toHaveLength(3);
      });

      const frozenHeaders = Array.from(
        host.querySelectorAll<HTMLElement>('.base-grid__header-cell--frozen-left')
      );
      expect(frozenHeaders.map(el => el.dataset.columnId)).toEqual(['c0', 'c1']);
      expect(frozenHeaders[0]!.style.left).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH}px`);
      expect(frozenHeaders[1]!.style.left).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 180}px`);
      expect(frozenHeaders[0]!.dataset.frozenLast).toBeUndefined();
      expect(frozenHeaders[1]!.dataset.frozenLast).toBe('true');

      const row0FrozenCells = Array.from(
        host.querySelectorAll<HTMLElement>('.base-grid__row[data-row-index="0"] .base-grid__cell--frozen-left')
      );
      expect(row0FrozenCells.map(el => el.dataset.columnId)).toEqual(['c0', 'c1']);
      expect(row0FrozenCells[0]!.style.left).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH}px`);
      expect(row0FrozenCells[1]!.style.left).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 180}px`);
      expect(row0FrozenCells[1]!.dataset.frozenLast).toBe('true');

      // 底部统计行同步冻结前两列
      const frozenSummaryCells = Array.from(
        host.querySelectorAll<HTMLElement>('.base-grid__summary-cell--frozen-left')
      );
      expect(frozenSummaryCells.map(el => el.dataset.summaryColumnId)).toEqual(['c0', 'c1']);
      expect(frozenSummaryCells[0]!.style.width).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 180}px`);
      expect(frozenSummaryCells[1]!.style.width).toBe('130px');

      // 取消冻结回 1 列
      frozenCount.value = 1;
      await nextTick();
      expect(host.querySelectorAll('.base-grid__header-cell--frozen-left')).toHaveLength(1);
    } finally {
      app.unmount();
      host.remove();
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('caps frozen columns in narrow viewports, keeps saved unfreeze menu, aligns summary and fill handle, and falls back to row-number only', async () => {
    let mockViewportWidth = 600;
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => mockViewportWidth),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => mockViewportWidth),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360),
    ];

    const fixture = createDevGridFixture({ rows: 3, columns: 6, delayMs: 0 });
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      { id: 'c1', label: '进度', type: 'text', width: 140 },
      { id: 'c2', label: '字数', type: 'number', width: 140 },
      { id: 'c3', label: '分类', type: 'text', width: 140 },
      { id: 'c4', label: '截稿', type: 'date', width: 140 },
      { id: 'c5', label: '备注', type: 'text', width: 160 },
    ];
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const frozenCount = ref(5);
    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table,
          columns,
          frozenColumnCount: frozenCount.value,
          'onUpdate:frozenColumnCount': (count: number) => {
            frozenCount.value = count;
          },
        }),
    });
    provideTestLocalization(app);

    try {
      app.mount(host);
      await vi.waitFor(() => {
        expect(host.querySelectorAll('.base-grid__row[data-row-id]')).toHaveLength(3);
      });

      // 视口 600，行号 52，保留 200 -> 预算 348 -> c0(180)+c1(140)=320，只实际固定前 2 列，边界落在 c1
      const frozenHeaders = Array.from(
        host.querySelectorAll<HTMLElement>('.base-grid__header-cell--frozen-left')
      );
      expect(frozenHeaders.map(el => el.dataset.columnId)).toEqual(['c0', 'c1']);
      expect(frozenHeaders[1]!.dataset.frozenLast).toBe('true');

      // 汇总行只冻结实际固定的前 2 列
      const frozenSummary = Array.from(
        host.querySelectorAll<HTMLElement>('.base-grid__summary-cell--frozen-left')
      );
      expect(frozenSummary.map(el => el.dataset.summaryColumnId)).toEqual(['c0', 'c1']);
      expect(frozenSummary[1]!.dataset.frozenLast).toBe('true');

      // 选中已降级为普通滚动列的 c2，填充柄应落在滚动轨道的 c2 上
      const c2Cell = host.querySelector<HTMLElement>(
        '.base-grid__row[data-row-index="0"] .base-grid__scroll-track .base-grid__cell[data-column-id="c2"]'
      );
      expect(c2Cell).not.toBeNull();
      c2Cell!.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      await nextTick();
      expect(c2Cell!.querySelector('[data-fill-handle="true"]')).not.toBeNull();

      // 列头菜单仍按保存的冻结数（5）为已进入滚动区的 c2 显示“取消冻结”
      const c2Header = host.querySelector<HTMLElement>(
        '.base-grid__header-cell[data-column-id="c2"]'
      );
      expect(c2Header).not.toBeNull();
      gridRef.value?.openColumnMenu('c2', c2Header!);
      await nextTick();
      const menuPanel = document.body.querySelector<HTMLElement>(
        '[data-column-menu-panel="true"]:not(.linnya-dropdown-leave-active)'
      );
      expect(menuPanel).not.toBeNull();
      expect(menuPanel!.querySelector('.base-grid__menu-opt--action-unfreeze')).not.toBeNull();
      expect(menuPanel!.querySelector('.base-grid__menu-opt--action-freeze')).toBeNull();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
    } finally {
      app.unmount();
      host.remove();
      for (const spy of spies) spy.mockRestore();
    }

    // 独立验证极窄视口（360px）：只固定行号列，标题列进入滚动轨道且保留行展开按钮与统计行对齐
    mockViewportWidth = 360;
    const ultraSpies = [
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(360),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360),
    ];
    const ultraHost = document.createElement('div');
    document.body.appendChild(ultraHost);
    const ultraApp = createApp({
      render: () =>
        h(BaseGrid, {
          table,
          columns,
          frozenColumnCount: 3,
        }),
    });
    provideTestLocalization(ultraApp);
    try {
      ultraApp.mount(ultraHost);
      await vi.waitFor(() => {
        expect(ultraHost.querySelectorAll('.base-grid__row[data-row-id]')).toHaveLength(3);
      });
      expect(ultraHost.querySelectorAll('.base-grid__header-cell--frozen-left')).toHaveLength(0);
      expect(
        ultraHost
          .querySelector<HTMLElement>('[data-header-row-number-cell="true"]')
          ?.dataset.frozenLast
      ).toBe('true');
      expect(
        ultraHost
          .querySelector<HTMLElement>('.base-grid__row[data-row-index="0"] [data-row-number-cell="true"]')
          ?.dataset.frozenLast
      ).toBe('true');
      const scrollingTitleCell = ultraHost.querySelector<HTMLElement>(
        '.base-grid__row[data-row-index="0"] .base-grid__scroll-track .base-grid__cell[data-column-id="c0"]'
      );
      expect(scrollingTitleCell).not.toBeNull();
      expect(scrollingTitleCell!.querySelector('[data-row-action="expand-detail"]')).not.toBeNull();
      const rowNumSummary = ultraHost.querySelector<HTMLElement>(
        '.base-grid__summary-cell--row-number-only'
      );
      expect(rowNumSummary).not.toBeNull();
      expect(rowNumSummary!.style.width).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH}px`);
    } finally {
      ultraApp.unmount();
      ultraHost.remove();
      for (const spy of ultraSpies) spy.mockRestore();
    }
  });

  it('supports keyboard Cmd/Ctrl+Enter submission for multi_select options, rejects duplicate lines, and prefills status defaults', async () => {
    const host = document.createElement('div');
    const anchor = document.createElement('button');
    anchor.type = 'button';
    host.appendChild(anchor);
    const mountRoot = document.createElement('div');
    host.appendChild(mountRoot);
    document.body.appendChild(host);

    const visible = ref(true);
    const submitted: BaseGridNewColumnSubmitPayload[] = [];
    const app = createApp({
      setup() {
        return () =>
          h(BaseGridNewColumnPopover, {
            visible: visible.value,
            anchorEl: anchor,
            onClose: () => {
              visible.value = false;
            },
            onSubmit: payload => {
              submitted.push(payload);
            },
          });
      },
    });
    provideTestLocalization(app);

    try {
      app.mount(mountRoot);
      await nextTick();
      await nextTick();

      const popover = document.body.querySelector<HTMLElement>('[data-new-column-popover="true"]')!;
      const nameInput = popover.querySelector<HTMLInputElement>(
        '[data-create-col-name="true"] input, input[data-create-col-name="true"]'
      )!;
      nameInput.value = '内容标签';
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();

      // 切到多选
      await pickColumnType(popover, '多选');

      const optionsTextarea = popover.querySelector<HTMLTextAreaElement>(
        '[data-create-col-options="true"] textarea, textarea[data-create-col-options="true"]'
      )!;

      // 重复选项拦截
      optionsTextarea.value = '深度\n深度';
      optionsTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      optionsTextarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })
      );
      await nextTick();
      expect(submitted).toHaveLength(0);
      expect(popover.querySelector('[role="alert"]')).not.toBeNull();

      // 普通 Enter 仅换行不提交；Ctrl+Enter 提交合法多选列
      optionsTextarea.value = '深度\n评测\n实战';
      optionsTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      optionsTextarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await nextTick();
      expect(submitted).toHaveLength(0);

      optionsTextarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })
      );
      await nextTick();
      expect(submitted).toHaveLength(1);
      expect(submitted[0]!.type).toBe('multi_select');
      expect(submitted[0]!.options?.map(o => o.name)).toEqual(['深度', '评测', '实战']);

      // 清空选项后切到状态列，自动预填默认状态并带合法类别
      optionsTextarea.value = '';
      optionsTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      await pickColumnType(popover, '状态');
      const statusTextarea = popover.querySelector<HTMLTextAreaElement>(
        '[data-create-col-options="true"] textarea, textarea[data-create-col-options="true"]'
      )!;
      expect(statusTextarea.value).toContain('待办');
      popover.querySelector<HTMLButtonElement>('[data-create-col-submit="true"]')!.click();
      await nextTick();
      expect(submitted).toHaveLength(2);
      expect(submitted[1]!.type).toBe('status');
      expect(submitted[1]!.options?.map(o => o.category)).toEqual(['todo', 'doing', 'done']);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('无锚点时以居中 Modal 打开并复用同一套类型选择与选项输入（支持鼠标与键盘操作）', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    const visible = ref(true);
    const submitted: BaseGridNewColumnSubmitPayload[] = [];
    const typeChanges: string[] = [];

    const app = createApp({
      setup() {
        return () =>
          h(BaseGridNewColumnPopover, {
            visible: visible.value,
            anchorEl: null,
            initialType: 'text',
            onClose: () => {
              visible.value = false;
            },
            'onUpdate:type': next => {
              typeChanges.push(next);
            },
            onSubmit: payload => {
              submitted.push(payload);
            },
          });
      },
    });
    provideTestLocalization(app);

    try {
      app.mount(host);
      await nextTick();
      await nextTick();

      // 无锚点走居中 Modal，不渲染锚定浮层
      const modalBody = document.body.querySelector<HTMLElement>('[data-column-dialog="create"]');
      expect(modalBody).not.toBeNull();
      expect(document.body.querySelector('[data-new-column-popover="true"]')).toBeNull();

      // 1. 鼠标切换类型为「状态」，与锚定弹层共用同一个类型下拉和多行选项输入
      const typeTrigger = columnTypeTrigger(modalBody!);
      await pickColumnType(modalBody!, '状态');
      expect(typeChanges).toEqual(['status']);

      const optionsTextarea = modalBody!.querySelector<HTMLTextAreaElement>(
        '[data-create-col-options="true"] textarea, textarea[data-create-col-options="true"]'
      )!;
      expect(optionsTextarea).not.toBeNull();
      expect(optionsTextarea.value).toContain('待办');

      // 2. 键盘输入列名 + 追加选项后 Ctrl+Enter 提交
      const nameInput = modalBody!.querySelector<HTMLInputElement>(
        '[data-create-col-name="true"] input, input[data-create-col-name="true"]'
      )!;
      nameInput.value = '流程状态';
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      optionsTextarea.value = '待办\n进行中\n待审核\n已完成';
      optionsTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();

      optionsTextarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })
      );
      await nextTick();

      expect(submitted).toHaveLength(1);
      expect(submitted[0]).toMatchObject({
        name: '流程状态',
        type: 'status',
        allowSimilar: false,
      });
      expect(submitted[0]!.options?.map(o => o.name)).toEqual(['待办', '进行中', '待审核', '已完成']);
      expect(submitted[0]!.options?.map(o => o.category)).toEqual(['todo', 'doing', 'review', 'done']);

      // 3. 键盘展开类型下拉后按 Esc 只收起下拉，再按 Esc 关闭 Modal
      typeTrigger.focus();
      typeTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await openTypeMenu();
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
      await vi.waitFor(() =>
        expect(document.body.querySelector('[role="listbox"][aria-label="列类型"]')).toBeNull()
      );
      expect(visible.value).toBe(true);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      expect(visible.value).toBe(false);
    } finally {
      app.unmount();
      host.remove();
    }
  });
});

describe('BaseGridNewColumnPopover (task columns)', () => {
  /** 任务列的菜单项带用途说明，按名称开头认项。 */
  function taskOption(menu: HTMLElement, label: string): HTMLElement {
    const option = Array.from(menu.querySelectorAll<HTMLElement>('[role="option"]')).find(item =>
      item.textContent?.trim().startsWith(label)
    );
    if (!option) throw new Error(`未找到任务列：${label}`);
    return option;
  }

  async function mountPopover(taskHolders: ReadonlyMap<BaseTaskColumnType, string>) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const submitted: BaseGridNewColumnSubmitPayload[] = [];
    const taskTypes: (BaseTaskColumnType | null)[] = [];
    // 宿主选中任务状态后才数记录，这里由测试按需改。
    const hasRecords = ref(false);
    const app = createApp({
      setup: () => () =>
        h(BaseGridNewColumnPopover, {
          visible: true,
          anchorEl: null,
          taskHolders,
          hasRecords: hasRecords.value,
          'onUpdate:taskType': (kind: BaseTaskColumnType | null) => {
            taskTypes.push(kind);
          },
          onSubmit: payload => {
            submitted.push(payload);
          },
        }),
    });
    provideTestLocalization(app);
    app.mount(host);
    await nextTick();
    await nextTick();
    const scope = document.body;
    const submit = () => {
      const button = scope.querySelector<HTMLButtonElement>('[data-create-col-submit="true"]');
      if (!button) throw new Error('未找到创建按钮');
      return button;
    };
    return {
      scope,
      submitted,
      taskTypes,
      hasRecords,
      submit,
      dispose: () => {
        app.unmount();
        host.remove();
      },
    };
  }

  it('adds the first task status with the four companion columns checked and names the batch in the button', async () => {
    const view = await mountPopover(new Map());
    try {
      columnTypeTrigger(view.scope).click();
      taskOption(await openTypeMenu(), '任务状态').click();
      await vi.waitFor(() => expect(columnTypeTrigger(view.scope).textContent).toContain('任务状态'));
      await nextTick();

      const name = view.scope.querySelector<HTMLInputElement>(
        '[data-create-col-name="true"] input, input[data-create-col-name="true"]'
      );
      expect(name?.value).toBe('任务状态');
      const companions = Array.from(
        view.scope.querySelectorAll<HTMLElement>('[data-new-col-companion]')
      ).map(item => [item.dataset.newColCompanion, item.querySelector('input')?.checked]);
      expect(companions).toEqual([
        ['task_assignee', true],
        ['task_priority', true],
        ['task_due', true],
        ['task_brief', true],
        ['task_inputs', false],
        ['task_outputs', false],
        ['task_prerequisites', false],
        ['task_acceptance', false],
      ]);
      expect(view.submit().textContent?.trim()).toBe('创建 5 列');
      // 宿主据此去数表里有没有记录；没有记录时不出说明，有记录时说明旧记录的状态为空。
      expect(view.taskTypes).toEqual(['task_status']);
      const existingNote = () => view.scope.querySelector('[data-new-col-existing-records="true"]');
      expect(existingNote()).toBeNull();
      view.hasRecords.value = true;
      await nextTick();
      expect(existingNote()?.textContent?.trim()).toBe('已有记录的任务状态为空，设为“待办”后 Agent 才能领取。');

      // 去掉截止日期、加上产出，按菜单里的先后提交。
      view.scope.querySelector<HTMLInputElement>('[data-new-col-companion="task_due"] input')?.click();
      await nextTick();
      view.scope.querySelector<HTMLInputElement>('[data-new-col-companion="task_outputs"] input')?.click();
      await nextTick();
      view.submit().click();
      expect(view.submitted).toEqual([
        expect.objectContaining({
          name: '任务状态',
          type: 'status',
          taskType: 'task_status',
          companions: ['task_assignee', 'task_priority', 'task_brief', 'task_outputs'],
        }),
      ]);
      expect(view.submitted[0]?.options).toBeUndefined();
    } finally {
      view.dispose();
    }
  });

  it('disables task kinds the table already has and keeps the default priority colors', async () => {
    const view = await mountPopover(new Map<BaseTaskColumnType, string>([['task_status', '进度']]));
    try {
      columnTypeTrigger(view.scope).click();
      const menu = await openTypeMenu();
      const status = taskOption(menu, '任务状态');
      expect(status.getAttribute('aria-disabled')).toBe('true');
      expect(status.textContent).toContain('已添加：进度');
      taskOption(menu, '优先级').click();
      await vi.waitFor(() => expect(columnTypeTrigger(view.scope).textContent).toContain('优先级'));
      await nextTick();

      expect(view.scope.querySelector('[data-new-col-companions="true"]')).toBeNull();
      const options = view.scope.querySelector<HTMLTextAreaElement>('textarea');
      expect(options?.value).toBe('紧急\n高\n普通\n低');
      view.submit().click();
      expect(view.submitted[0]).toMatchObject({ name: '优先级', type: 'select', taskType: 'task_priority' });
      expect(view.submitted[0]?.options?.map(o => [o.name, o.color])).toEqual([
        ['紧急', 'red'],
        ['高', 'orange'],
        ['普通', 'blue'],
        ['低', 'gray'],
      ]);
    } finally {
      view.dispose();
    }
  });
});
