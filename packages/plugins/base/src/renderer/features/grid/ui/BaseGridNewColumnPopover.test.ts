// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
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

describe('BaseGridNewColumnPopover (inline type list & placement)', () => {
  it('expands grouped searchable type list inline above Cancel/Confirm and supports keyboard selection & Escape', async () => {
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

      // 展开内联类型列表：位于类型触发器之后、取消/确定之前（不覆盖取消/确定）
      const typeTrigger = popover!.querySelector<HTMLButtonElement>(
        '[data-new-col-type-trigger="true"]'
      )!;
      typeTrigger.click();
      await nextTick();

      const typePanel = popover!.querySelector<HTMLElement>('[data-new-col-type-panel="true"]');
      const actionsRow = popover!.querySelector<HTMLElement>('[data-new-col-actions="true"]');
      expect(typePanel).not.toBeNull();
      expect(actionsRow).not.toBeNull();
      // 取消/确定与类型列表在同一个弹层流里且排在类型列表之后
      expect(
        Boolean(typePanel!.compareDocumentPosition(actionsRow!) & Node.DOCUMENT_POSITION_FOLLOWING)
      ).toBe(true);

      // 分组标题：基础 / 选项 / 关联 / 自动
      const groupTitles = Array.from(
        typePanel!.querySelectorAll<HTMLElement>('.base-grid__new-col-type-group-title')
      ).map(el => el.textContent?.trim());
      expect(groupTitles).toEqual(['基础', '选项', '关联', '自动']);

      // 当前选中的文本项有 aria-selected="true" 且图标与列头一致
      const textOpt = typePanel!.querySelector<HTMLButtonElement>(
        '[data-new-col-type-option="text"]'
      )!;
      expect(textOpt.getAttribute('aria-selected')).toBe('true');
      expect(textOpt.querySelector('[data-column-type-icon="text"]')).not.toBeNull();

      // 搜索过滤 + 键盘回车选择“单选”
      const searchInput = typePanel!.querySelector<HTMLInputElement>(
        '[data-new-col-type-search="true"] input, input[data-new-col-type-search="true"]'
      )!;
      searchInput.value = '单选';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      const visibleOptions = typePanel!.querySelectorAll('[role="option"]');
      expect(visibleOptions).toHaveLength(1);
      expect(visibleOptions[0]?.getAttribute('data-new-col-type-option')).toBe('select');

      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await nextTick();
      expect(popover!.querySelector('[data-new-col-type-panel="true"]')).toBeNull();
      expect(typeTrigger.textContent).toContain('单选');

      // 再打开列表后按 Escape 仅收起列表，不关闭整个弹层
      typeTrigger.click();
      await nextTick();
      expect(popover!.querySelector('[data-new-col-type-panel="true"]')).not.toBeNull();
      const searchAgain = popover!.querySelector<HTMLInputElement>(
        '[data-new-col-type-search="true"] input, input[data-new-col-type-search="true"]'
      )!;
      searchAgain.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      expect(popover!.querySelector('[data-new-col-type-panel="true"]')).toBeNull();
      expect(visible.value).toBe(true);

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
        expect(host.querySelectorAll('.base-grid__header-cell--frozen-left')).toHaveLength(2);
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
      popover.querySelector<HTMLButtonElement>('[data-new-col-type-trigger="true"]')!.click();
      await nextTick();
      popover.querySelector<HTMLButtonElement>('[data-new-col-type-option="multi_select"]')!.click();
      await nextTick();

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
      popover.querySelector<HTMLButtonElement>('[data-new-col-type-trigger="true"]')!.click();
      await nextTick();
      popover.querySelector<HTMLButtonElement>('[data-new-col-type-option="status"]')!.click();
      await nextTick();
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

      // 1. 鼠标切换类型为「状态」，共享同一套分组类型面板与多行选项输入
      const typeTrigger = modalBody!.querySelector<HTMLButtonElement>(
        '[data-new-col-type-trigger="true"]'
      )!;
      typeTrigger.click();
      await nextTick();
      const statusOpt = modalBody!.querySelector<HTMLButtonElement>(
        '[data-new-col-type-option="status"]'
      )!;
      expect(statusOpt).not.toBeNull();
      statusOpt.click();
      await nextTick();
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

      // 3. 键盘展开类型面板后按 Esc 只收起类型列表，再按 Esc 关闭 Modal
      typeTrigger.focus();
      typeTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await nextTick();
      expect(modalBody!.querySelector('[data-new-col-type-panel="true"]')).not.toBeNull();

      const searchInput = modalBody!.querySelector<HTMLInputElement>(
        '[data-new-col-type-search="true"] input, input[data-new-col-type-search="true"]'
      )!;
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      expect(modalBody!.querySelector('[data-new-col-type-panel="true"]')).toBeNull();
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
