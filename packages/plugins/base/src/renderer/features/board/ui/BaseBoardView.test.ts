// @vitest-environment jsdom
import { BOARD_CLASSES } from '@linnya/renderer-ui';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource } from '@plugin/base/shared';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import {
  BaseGridViewToolbar,
  type BaseGridColumn,
  type BaseGridTableSource,
  type BaseGridTaskActionRequest,
  type BaseGridTaskPort,
  type BaseGridTaskRowState,
} from '../../grid';
import type { BaseBoardExposedHandle } from '../definitions/boardTypes';
import BaseBoardView from './BaseBoardView.vue';

function createLargeBoardSource(totalPerLane: number) {
  const moved: { rowId: string; value: string | null }[] = [];
  const source: BaseRowWindowSource = {
    async groups() {
      return {
        groups: [
          { key: null, count: 2 },
          { key: 'st_todo', count: totalPerLane },
          { key: 'st_doing', count: 3 },
        ],
        version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
      };
    },
    async readWindow(req) {
      const key = req.group?.key ?? null;
      const total = key === null ? 2 : key === 'st_todo' ? totalPerLane : 3;
      const start = req.window.kind === 'range' ? req.window.start : 0;
      const limit = Math.min(req.window.limit, Math.max(0, total - start));
      const rows = Array.from({ length: limit }, (_, idx) => {
        const pos = start + idx;
        return {
          rowId: `${key ?? 'unset'}_${pos}`,
          version: 1,
          cells: {
            c0: `${key ?? '空'} 卡片 #${pos + 1}`,
            c2: key,
            c1: (pos + 1) * 100,
          },
        };
      });
      return { start, rows, nextCursor: null };
    },
    async count() {
      return totalPerLane + 5;
    },
    async locate() {
      return 0;
    },
    subscribe() {
      return () => {};
    },
    async writeCell(req) {
      moved.push({ rowId: req.rowId, value: req.value as string | null });
      return {
        ok: true,
        result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
      };
    },
  };
  return { source, moved };
}

describe('BaseBoardView', () => {
  it('renders BOARD_CLASSES lanes with unset last, virtualizes large lanes, supports arrow/Enter keyboard nav and card move menu', async () => {
    const { source, moved } = createLargeBoardSource(2000);
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '任务标题', type: 'text', width: 180 },
      {
        id: 'c2',
        label: '状态',
        type: 'status',
        width: 120,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        ],
      },
      { id: 'c1', label: '预算', type: 'number', width: 110 },
    ];
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_board',
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const openedDetails: string[] = [];
    const emittedCardFieldUpdates: (readonly string[])[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          titleColumnId: 'c0',
          table,
          columns,
          groupColumnId: 'c2',
          onOpenRowDetail: (id: string) => openedDetails.push(id),
          'onUpdate:cardColumnIds': (ids: readonly string[]) => emittedCardFieldUpdates.push(ids),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(520);
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelectorAll(`.${BOARD_CLASSES.lane}`)).toHaveLength(3);
        expect(host.querySelector('[data-board-card-row-id="unset_0"]')).not.toBeNull();
      });

      // 声明选项列排在前面，空值列排在最后且带 laneUnset 类；2000 行的“待办”列只虚拟挂载少量卡片。
      const laneEls = Array.from(host.querySelectorAll<HTMLElement>(`.${BOARD_CLASSES.lane}`));
      expect(laneEls[laneEls.length - 1].classList.contains(BOARD_CLASSES.laneUnset)).toBe(true);
      expect(laneEls[0].querySelector('[data-board-lane-count]')?.textContent?.trim()).toBe('2000');
      const todoMountedCards = laneEls[0].querySelectorAll(`.${BOARD_CLASSES.card}`);
      expect(todoMountedCards.length).toBeGreaterThan(0);
      expect(todoMountedCards.length).toBeLessThan(30);

      // 键盘方向键导航：下移到同列第 2 张、左移到“进行中”列、回车打开详情。
      const firstCard = host.querySelector<HTMLElement>('[data-board-card-row-id="unset_0"]')!;
      firstCard.focus();
      firstCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await nextTick();
      expect((document.activeElement as HTMLElement | null)?.dataset.boardCardRowId).toBe('unset_1');

      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
      );
      await nextTick();
      expect((document.activeElement as HTMLElement | null)?.dataset.boardCardRowId).toBe(
        'st_doing_1'
      );

      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
      await nextTick();
      expect(openedDetails).toEqual(['st_doing_1']);

      // 卡片菜单“移至”收成子菜单，展开后选分组触发单格写入。
      host.querySelector<HTMLButtonElement>('[data-board-card-menu="unset_0"]')?.click();
      await nextTick();
      const moveEntry = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        el => el.textContent?.trim() === '移至'
      );
      expect(moveEntry).not.toBeUndefined();
      expect(moveEntry?.getAttribute('aria-haspopup')).toBe('menu');
      moveEntry?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await nextTick();
      const moveItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        el => el.textContent?.includes('进行中')
      );
      expect(moveItem).not.toBeUndefined();
      moveItem?.click();
      await vi.waitFor(() => {
        expect(moved).toEqual([{ rowId: 'unset_0', value: 'st_doing' }]);
      });

      // 配置卡片字段只发出配置变更事件。
      host.querySelector<HTMLButtonElement>('[data-board-fields-trigger="true"]')?.click();
      await nextTick();
      document.querySelector<HTMLElement>('[data-board-field-toggle="c1"]')?.click();
      await nextTick();
      expect(emittedCardFieldUpdates).toEqual([[]]);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('hides empty-value fields on cards and caps 11 fields with an overflow hint', async () => {
    const extraCols: BaseGridColumn[] = Array.from({ length: 11 }, (_, idx) => ({
      id: `f${idx}`,
      label: `字段${idx + 1}`,
      type: 'text',
      width: 120,
    }));
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      {
        id: 'c2',
        label: '状态',
        type: 'status',
        width: 120,
        options: [{ id: 'st_todo', name: '待办', category: 'todo', color: 'gray' }],
      },
      ...extraCols,
    ];
    const source: BaseRowWindowSource = {
      async groups() {
        return {
          groups: [{ key: 'st_todo', count: 3 }],
          version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow(req) {
        if (req.group?.key !== 'st_todo') return { start: 0, rows: [], nextCursor: null };
        return {
          start: 0,
          rows: [
            {
              rowId: 'r_full',
              version: 1,
              cells: {
                c0: '满字段卡片',
                c2: 'st_todo',
                ...Object.fromEntries(extraCols.map((c, i) => [c.id, `值 ${i + 1}`])),
              },
            },
            {
              rowId: 'r_sparse',
              version: 1,
              cells: {
                c0: '稀疏卡片',
                c2: 'st_todo',
                f0: '仅有两项之一',
                f1: '',
                f2: null,
                f3: '仅有两项之二',
              },
            },
            {
              rowId: 'r_empty',
              version: 1,
              cells: {
                c0: '仅标题卡片',
                c2: 'st_todo',
                f0: '',
                f1: null,
              },
            },
          ],
          nextCursor: null,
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
      async writeCell() {
        return { ok: true, result: { rowId: 'r_full', columnId: 'c2', version: 2 } };
      },
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          titleColumnId: 'c0',
          table: { source, containerId: 'tbl_many', columnIds: columns.map(c => c.id), sorts: [] },
          columns,
          groupColumnId: 'c2',
          cardColumnIds: extraCols.map(c => c.id),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-board-card-row-id="r_full"]')).not.toBeNull();
        expect(host.querySelector('[data-board-card-row-id="r_sparse"]')).not.toBeNull();
        expect(host.querySelector('[data-board-card-row-id="r_empty"]')).not.toBeNull();
      });

      const fullCard = host.querySelector<HTMLElement>('[data-board-card-row-id="r_full"]')!;
      expect(fullCard.querySelectorAll('[data-board-card-field]')).toHaveLength(6);
      expect(fullCard.querySelector('[data-board-card-more]')?.textContent?.trim()).toBe('另有 5 个字段');

      const sparseCard = host.querySelector<HTMLElement>('[data-board-card-row-id="r_sparse"]')!;
      expect(sparseCard.querySelectorAll('[data-board-card-field]')).toHaveLength(2);
      expect(sparseCard.querySelector('[data-board-card-more]')).toBeNull();

      const emptyCard = host.querySelector<HTMLElement>('[data-board-card-row-id="r_empty"]')!;
      expect(emptyCard.querySelectorAll('[data-board-card-field]')).toHaveLength(0);
      expect(emptyCard.querySelector('.base-board__card-fields')).toBeNull();

    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('看板卡片正面不堆按钮，卡片菜单按端口动作状态提供待审核的通过/退回与进行中的收回入口', async () => {
    const taskCalls: BaseGridTaskActionRequest[] = [];
    const statusByRow = new Map<string, string>([
      ['r_todo', 'st_todo'],
      ['r_doing', 'st_doing'],
      ['r_review', 'st_review'],
    ]);
    const rowsByLane = () => {
      const all = [
        { rowId: 'r_todo', version: 1, cells: { c0: '待办卡片', c2: statusByRow.get('r_todo')! } },
        { rowId: 'r_doing', version: 2, cells: { c0: '进行中卡片', c2: statusByRow.get('r_doing')! } },
        { rowId: 'r_review', version: 3, cells: { c0: '待审核卡片', c2: statusByRow.get('r_review')! } },
      ];
      return all;
    };

    const taskStates: Record<string, BaseGridTaskRowState> = {
      r_todo: {
        rowId: 'r_todo',
        claimantLabel: null,
        lastActivityAt: null,
        actions: {
          reclaim: { visible: false, disabled: false },
          approve: { visible: false, disabled: false },
          return: { visible: false, disabled: false },
        },
      },
      r_doing: {
        rowId: 'r_doing',
        claimantLabel: '写作 Agent',
        claimedByOther: true,
        lastActivityAt: Date.now() - 60_000,
        actions: {
          reclaim: { visible: true, disabled: false },
          cancel: { visible: true, disabled: false },
          approve: { visible: false, disabled: false },
          return: { visible: false, disabled: false },
        },
      },
      r_review: {
        rowId: 'r_review',
        reviewOutputs: { documentIds: ['chapter'], changedDocumentIds: ['chapter'] },
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: Date.now() - 30_000,
        actions: {
          reclaim: { visible: false, disabled: false },
          approve: { visible: true, disabled: false },
          return: { visible: true, disabled: false },
        },
      },
    };

    const tasks: BaseGridTaskPort = {
      getRowState: row => taskStates[row.rowId] ?? null,
      async executeAction(req) {
        taskCalls.push(req);
        if (req.action === 'return') {
          statusByRow.set(req.rowId, 'st_todo');
          taskStates[req.rowId] = { ...taskStates.r_todo, rowId: req.rowId };
        } else if (req.action === 'reclaim') {
          statusByRow.set(req.rowId, 'st_todo');
          taskStates[req.rowId] = { ...taskStates.r_todo, rowId: req.rowId };
        }
        return { ok: true, version: req.version + 1, rowState: taskStates[req.rowId] };
      },
    };

    const source: BaseRowWindowSource = {
      async groups() {
        const all = rowsByLane();
        return {
          groups: ['st_todo', 'st_doing', 'st_review'].map(key => ({
            key,
            count: all.filter(r => r.cells.c2 === key).length,
          })),
          version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow(req) {
        const key = req.group?.key;
        const matched = rowsByLane().filter(r => r.cells.c2 === key);
        return { start: 0, rows: matched, nextCursor: null };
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

    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '任务标题', type: 'text', width: 180 },
      {
        id: 'c2',
        label: '状态',
        type: 'status',
        width: 120,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
          { id: 'st_review', name: '待审核', category: 'review', color: 'orange' },
        ],
      },
    ];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          titleColumnId: 'c0',
          table: {
            source,
            containerId: 'tbl_board_tasks',
            columnIds: columns.map(c => c.id),
            sorts: [],
            tasks,
          },
          columns,
          groupColumnId: 'c2',
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-board-card-row-id="r_review"]')).not.toBeNull();
        expect(host.querySelector('[data-board-card-row-id="r_doing"]')).not.toBeNull();
      });

      // 卡片正面不堆审批/收回按钮：只有标题按钮和「…」更多按钮。
      const reviewCard = host.querySelector<HTMLElement>('[data-board-card-row-id="r_review"]')!;
      expect(reviewCard.querySelectorAll('button')).toHaveLength(2);
      expect(reviewCard.textContent).not.toContain('通过');
      expect(reviewCard.textContent).not.toContain('退回');

      // 待办卡片菜单不含任务动作。
      host.querySelector<HTMLButtonElement>('[data-board-card-menu="r_todo"]')?.click();
      await nextTick();
      const todoMenu = document.body.querySelector<HTMLElement>('[data-board-card-menu-panel="true"]')!;
      expect(todoMenu.textContent).not.toContain('通过');
      expect(todoMenu.textContent).not.toContain('收回');
      expect(todoMenu.textContent).not.toContain('领取');
      host.querySelector<HTMLButtonElement>('[data-board-card-menu="r_todo"]')?.click();
      await nextTick();

      // 待审核卡片菜单含“通过”“退回”；点“退回”弹出意见浮层并阻止空提交。
      host.querySelector<HTMLButtonElement>('[data-board-card-menu="r_review"]')?.click();
      await nextTick();
      const reviewMenu = document.body.querySelector<HTMLElement>('[data-board-card-menu-panel="true"]')!;
      expect(reviewMenu.textContent).toContain('交付后有修改');
      expect(reviewMenu.textContent).toContain('通过');
      expect(reviewMenu.textContent).toContain('退回');
      const returnOpt = Array.from(reviewMenu.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        el => el.textContent?.trim() === '退回'
      )!;
      returnOpt.click();
      await nextTick();

      const popover = document.body.querySelector<HTMLElement>('[data-task-return-popover="true"]')!;
      expect(popover).not.toBeNull();
      const submitBtn = popover.querySelector<HTMLButtonElement>('[data-task-return-submit="true"]')!;
      expect(submitBtn.disabled).toBe(true);
      const textarea = popover.querySelector<HTMLTextAreaElement>('textarea')!;
      textarea.value = '请补充数据来源说明';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      submitBtn.click();

      await vi.waitFor(() => {
        expect(taskCalls).toContainEqual(
          expect.objectContaining({
            rowId: 'r_review',
            action: 'return',
            note: '请补充数据来源说明',
          })
        );
      });

      // 进行中卡片菜单：“移回待办”在任务组，“取消任务”是危险操作，固定在分隔线后的最后一组。
      host.querySelector<HTMLButtonElement>('[data-board-card-menu="r_doing"]')?.click();
      await nextTick();
      const doingMenu = document.body.querySelector<HTMLElement>('[data-board-card-menu-panel="true"]')!;
      expect(doingMenu.textContent).toContain('移回待办');
      const doingItems = Array.from(doingMenu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      const lastDoingItem = doingItems[doingItems.length - 1]!;
      expect(lastDoingItem.textContent?.trim()).toBe('取消任务');
      expect(lastDoingItem.classList.contains('linnya-ui-is-danger')).toBe(true);
      expect(lastDoingItem.previousElementSibling?.getAttribute('role')).toBe('separator');
      const reclaimOpt = doingItems.find(item => item.textContent?.trim() === '移回待办')!;
      expect(reclaimOpt.classList.contains('linnya-ui-is-danger')).toBe(false);
      reclaimOpt.click();
      await nextTick();

      expect(document.body.textContent).toContain('原领取对话会收到通知');
      // 勾选“同时停下”后，选择随移回待办一起交给任务端口。
      document.body.querySelector<HTMLInputElement>('[data-task-stop-run="true"] input')!.click();
      await nextTick();
      const confirmBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.alert-dialog-footer button')).find(
        btn => btn.textContent?.trim() === '移回待办'
      )!;
      confirmBtn.click();
      await vi.waitFor(() => {
        expect(taskCalls).toContainEqual(
          expect.objectContaining({ rowId: 'r_doing', action: 'reclaim', stopActiveRun: true })
        );
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('keeps scroll-fade mask on outer scroll host instead of inner board grid when horizontally scrolled in narrow viewport', async () => {
    const { source } = createLargeBoardSource(5);
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '任务标题', type: 'text', width: 180 },
      {
        id: 'c2',
        label: '状态',
        type: 'status',
        width: 120,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
          { id: 'st_review', name: '待审核', category: 'review', color: 'orange' },
          { id: 'st_done', name: '已完成', category: 'done', color: 'green' },
        ],
      },
    ];
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_board_narrow',
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const host = document.createElement('div');
    host.style.width = '700px';
    host.style.height = '640px';
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          titleColumnId: 'c0',
          table,
          columns,
          groupColumnId: 'c2',
        }),
    });

    app.mount(host);
    try {
      await vi.waitFor(() => {
        const lanes = host.querySelectorAll('[data-board-lane-key]');
        expect(lanes.length).toBe(5);
      });

      const scrollHost = host.querySelector<HTMLElement>('.base-board__scroll-host')!;
      const boardGrid = host.querySelector<HTMLElement>('.base-board__grid')!;

      // 模拟窄容器（700px）横向溢出（5 列总宽 1196px），并滚到最右侧。
      Object.defineProperty(scrollHost, 'clientWidth', { configurable: true, value: 700 });
      Object.defineProperty(scrollHost, 'scrollWidth', { configurable: true, value: 1196 });
      scrollHost.scrollLeft = 0;
      scrollHost.dispatchEvent(new Event('scroll'));
      await nextTick();

      expect(scrollHost.classList.contains('base-board__scroll-host--fade-right')).toBe(true);
      expect(scrollHost.classList.contains('base-board__scroll-host--fade-left')).toBe(false);
      // 内层 grid 绝不能挂 linnya-ui-can-scroll-left/right（否则 BOARD_CLASSES 的 mask-image 会按窄框宽度裁掉右侧列）。
      expect(boardGrid.classList.contains('linnya-ui-can-scroll-left')).toBe(false);
      expect(boardGrid.classList.contains('linnya-ui-can-scroll-right')).toBe(false);

      // 横滚到最右端：仅外层滚动容器左侧渐隐，非空最右列的首张卡片菜单可正常打开。
      scrollHost.scrollLeft = 496;
      scrollHost.dispatchEvent(new Event('scroll'));
      await nextTick();

      expect(scrollHost.classList.contains('base-board__scroll-host--fade-left')).toBe(true);
      expect(scrollHost.classList.contains('base-board__scroll-host--fade-right')).toBe(false);
      expect(boardGrid.classList.contains('linnya-ui-can-scroll-left')).toBe(false);
      expect(boardGrid.classList.contains('linnya-ui-can-scroll-right')).toBe(false);

      const doingLane = host.querySelector<HTMLElement>('[data-board-lane-key="s:st_doing"]')!;
      const firstCardMore = doingLane.querySelector<HTMLButtonElement>(
        '[data-board-card-index="0"] button[aria-label]'
      )!;
      firstCardMore.click();
      await nextTick();
      expect(document.body.querySelector('[data-board-card-menu-panel="true"]')).not.toBeNull();
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('supports creating a new card at the bottom of any lane carrying that lane value', async () => {
    const rows: Array<{ rowId: string; version: number; cells: Record<string, string | null> }> = [
      { rowId: 'r_doing_0', version: 1, cells: { c0: '已有进行中卡片', c2: 'st_doing' } },
    ];
    const addRowSpy = vi.fn(
      async (req: {
        readonly containerId: string;
        readonly afterRowId: string | null;
        readonly cells?: Readonly<Record<string, unknown>>;
      }) => {
        const nextId = `r_new_${rows.length + 1}`;
        rows.push({
          rowId: nextId,
          version: 1,
          cells: {
            c0: (req.cells?.c0 as string | null) ?? '',
            c2: (req.cells?.c2 as string | null) ?? null,
          },
        });
        return { ok: true as const, result: { rowId: nextId, version: 1 } };
      }
    );

    const source: BaseRowWindowSource = {
      operations: {
        addRow: addRowSpy,
        deleteRow: async () => ({ ok: false, code: 'unsupported', message: 'unsupported' }),
        moveRow: async () => ({ ok: false, code: 'unsupported', message: 'unsupported' }),
        saveViewColumns: async () => ({ ok: true, result: { viewId: 'v', revision: 1 } }),
        writeCells: async () => ({ ok: true, result: [] }),
      },
      async groups() {
        const counts = new Map<string | null, number>();
        for (const r of rows) {
          const k = r.cells.c2 ?? null;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        return {
          groups: Array.from(counts.entries()).map(([key, count]) => ({ key, count })),
          version: { dataRevision: rows.length, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow(req) {
        const key = req.group?.key ?? null;
        const matched = rows.filter(r => (r.cells.c2 ?? null) === key);
        const start = req.window.kind === 'range' ? req.window.start : 0;
        return { start, rows: matched.slice(start, start + req.window.limit), nextCursor: null };
      },
      async count() {
        return rows.length;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: true, result: { rowId: 'r_doing_0', columnId: 'c2', version: 2 } };
      },
    };

    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '任务标题', type: 'text', width: 180 },
      {
        id: 'c2',
        label: '状态',
        type: 'status',
        width: 120,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        ],
      },
    ];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          titleColumnId: 'c0',
          table: {
            source,
            containerId: 'tbl_board_add',
            columnIds: columns.map(c => c.id),
            sorts: [],
          },
          columns,
          groupColumnId: 'c2',
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelectorAll('[data-board-lane-add="true"]')).toHaveLength(3);
      });

      // “新建”入口紧跟在列内最后一张卡片下方（位于滚动容器内、紧随 cards track 之后），而不是悬在列最底端。
      const doingViewport = host.querySelector<HTMLElement>(
        '[data-board-lane-key="s:st_doing"] .base-board__lane-viewport'
      );
      const doingTrack = doingViewport?.querySelector<HTMLElement>('.base-board__lane-track');
      const doingFooter = doingViewport?.querySelector<HTMLElement>('.base-board__lane-footer');
      expect(doingViewport).not.toBeNull();
      expect(doingTrack).not.toBeNull();
      expect(doingFooter).not.toBeNull();
      expect(doingTrack?.nextElementSibling).toBe(doingFooter);

      // 1. 在“进行中”列底部点“新建”，输入标题并回车创建 -> 带入 c2: 'st_doing' 且 afterRowId 为该列尾卡。
      host
        .querySelector<HTMLButtonElement>('[data-board-lane-add-key="s:st_doing"]')
        ?.click();
      await nextTick();
      const input = host.querySelector<HTMLInputElement>(
        '[data-board-lane-composer-key="s:st_doing"] input'
      )!;
      expect(input).not.toBeNull();
      input.value = '补齐看板新建卡';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await vi.waitFor(() => {
        expect(addRowSpy).toHaveBeenCalledTimes(1);
      });
      expect(addRowSpy).toHaveBeenLastCalledWith({
        containerId: 'tbl_board_add',
        afterRowId: 'r_doing_0',
        cells: { c0: '补齐看板新建卡', c2: 'st_doing' },
      });
      await vi.waitFor(() => {
        const doingLane = host.querySelector<HTMLElement>('[data-board-lane-key="s:st_doing"]')!;
        expect(doingLane.querySelector('[data-board-lane-count]')?.textContent?.trim()).toBe('2');
        expect(doingLane.textContent).toContain('补齐看板新建卡');
      });

      // 2. 在末尾“未设置”列点“新建”并创建 -> 带入 c2: null。
      host.querySelector<HTMLButtonElement>('[data-board-lane-add-key="null"]')?.click();
      await nextTick();
      const unsetInput = host.querySelector<HTMLInputElement>(
        '[data-board-lane-composer-key="null"] input'
      )!;
      unsetInput.value = '未归类事项';
      unsetInput.dispatchEvent(new Event('input', { bubbles: true }));
      host.querySelector<HTMLButtonElement>('[data-board-lane-composer-submit="true"]')?.click();
      await vi.waitFor(() => {
        expect(addRowSpy).toHaveBeenCalledTimes(2);
      });
      expect(addRowSpy).toHaveBeenLastCalledWith({
        containerId: 'tbl_board_add',
        afterRowId: null,
        cells: { c0: '未归类事项', c2: null },
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('supports shared toolbar filter, sort, and find on board without rendering row height or group switcher', async () => {
    const allRows = [
      { rowId: 'r0', version: 1, cells: { c0: '首页改版方案', c2: 'st_todo' } },
      { rowId: 'r1', version: 1, cells: { c0: '登录鉴权联调', c2: 'st_doing' } },
      { rowId: 'r2', version: 1, cells: { c0: '首页动画验收', c2: 'st_doing' } },
    ];
    const source: BaseRowWindowSource = {
      async groups() {
        return {
          groups: [
            { key: 'st_todo', count: 1 },
            { key: 'st_doing', count: 2 },
          ],
          version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow(req) {
        const key = req.group?.key ?? null;
        const matched = allRows.filter(r => r.cells.c2 === key);
        return { start: 0, rows: matched, nextCursor: null };
      },
      async find(req, search) {
        const key = req.group?.key ?? null;
        const matched = allRows.filter(r => r.cells.c2 === key);
        const q = search.text.trim().toLowerCase();
        const indices = matched.flatMap((r, idx) =>
          String(r.cells.c0 ?? '').toLowerCase().includes(q) ? [idx] : []
        );
        return { indices, version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 } };
      },
      async count() {
        return allRows.length;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: true, result: { rowId: 'r0', columnId: 'c2', version: 2 } };
      },
    };
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      {
        id: 'c2',
        label: '状态',
        type: 'status',
        width: 120,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        ],
      },
    ];
    const boardRef = shallowRef<BaseBoardExposedHandle | null>(null);
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_board_find',
      columnIds: ['c0', 'c2'],
      sorts: [],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h('div', [
          h(BaseGridViewToolbar, {
            columns,
            showGroup: false,
            findState: boardRef.value?.getFindState(),
            'onFind:open': () => boardRef.value?.openFind(),
            'onFind:close': () => boardRef.value?.closeFind(),
            'onFind:query': (text: string) => boardRef.value?.setFindQuery(text),
            'onFind:next': () => boardRef.value?.nextFindMatch(),
            'onFind:prev': () => boardRef.value?.prevFindMatch(),
          }),
          h(BaseBoardView, {
            titleColumnId: 'c0',
            ref: inst => {
              boardRef.value = inst as BaseBoardExposedHandle | null;
            },
            table,
            columns,
            groupColumnId: 'c2',
          }),
        ]),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-board-card-row-id="r0"]')).not.toBeNull();
      });

      // 工具条在看板下显示筛选、排序、查找，不显示行高和分组菜单
      expect(host.querySelector('[data-toolbar-trigger="filter"]')).not.toBeNull();
      expect(host.querySelector('[data-toolbar-trigger="sort"]')).not.toBeNull();
      expect(host.querySelector('[data-toolbar-trigger="find"]')).not.toBeNull();
      expect(host.querySelector('[data-toolbar-row-height="true"]')).toBeNull();
      expect(host.querySelector('[data-toolbar-group-menu="true"]')).toBeNull();

      // 查找“首页”命中两张跨泳道卡片并可切换高亮
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="find"]')?.click();
      await nextTick();
      const input = host.querySelector<HTMLInputElement>('[data-toolbar-find-input="true"]')!;
      input.value = '首页';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.waitFor(() => {
        expect(host.querySelector('[data-toolbar-find-counter="true"]')?.textContent?.trim()).toBe('1 / 2');
      });
      expect(
        host.querySelector('[data-board-card-row-id="r0"]')?.getAttribute('data-find-match')
      ).toBe('true');

      host.querySelector<HTMLButtonElement>('[data-toolbar-find-next="true"]')?.click();
      await nextTick();
      expect(host.querySelector('[data-toolbar-find-counter="true"]')?.textContent?.trim()).toBe('2 / 2');
      expect(
        host.querySelector('[data-board-card-row-id="r2"]')?.getAttribute('data-find-match')
      ).toBe('true');
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('卡片菜单与右键菜单在文案、顺序与分组上与表格/画廊对齐，「在下方新建记录」带上当前泳道分组值且支持 Esc 关闭', async () => {
    const addRowSpy = vi.fn(async () => ({
      ok: true as const,
      result: { rowId: 'r_inserted', version: 1 },
    }));
    const duplicateRowSpy = vi.fn(async () => ({
      ok: true as const,
      result: { rowId: 'r_dup', version: 1 },
    }));
    const deleteRowSpy = vi.fn(async () => ({
      ok: true as const,
      result: { rowId: 'r_doing_0', version: 2 },
    }));
    const fixture = createLargeBoardSource(1);
    const boardCols: readonly BaseGridColumn[] = [
      { id: 'c0', label: '任务标题', type: 'text', width: 180 },
      {
        id: 'c2',
        label: '状态',
        type: 'status',
        width: 120,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        ],
      },
      { id: 'c1', label: '预算', type: 'number', width: 110 },
    ];
    const source: BaseRowWindowSource = {
      ...fixture.source,
      operations: {
        writeCells: vi.fn(async () => ({ ok: true as const, result: [] })),
        addRow: addRowSpy,
        duplicateRow: duplicateRowSpy,
        deleteRow: deleteRowSpy,
        moveRow: vi.fn(async req => ({ ok: true as const, result: { rowId: req.rowId, version: 2 } })),
        saveViewColumns: vi.fn(async () => ({ ok: true as const, result: { viewId: 'v1', revision: 2 } })),
      },
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          titleColumnId: 'c0',
          table: {
            containerId: 'tbl_board_menu_align',
            columnIds: boardCols.map(c => c.id),
            source,
          },
          columns: boardCols,
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-board-card-row-id="st_doing_0"]')).not.toBeNull();
      });

      // 1. 卡片右键打开菜单，校验文案与分组顺序
      const doingCard = host.querySelector<HTMLElement>('[data-board-card-row-id="st_doing_0"]')!;
      doingCard.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 160 })
      );
      await nextTick();

      const menuPanel = document.body.querySelector<HTMLElement>(
        '[data-board-card-menu-panel="true"]'
      )!;
      expect(menuPanel).not.toBeNull();
      const labels = Array.from(menuPanel.querySelectorAll<HTMLElement>('[role="menuitem"]')).map(
        el => el.textContent?.trim()
      );
      expect(labels.slice(0, 3)).toEqual(['打开详情', '复制记录', '在下方新建记录']);
      expect(labels[labels.length - 1]).toBe('移入回收站');

      // 2. 点击「在下方新建记录」携带当前泳道 st_doing 的分组值
      const insertBtn = Array.from(menuPanel.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        el => el.textContent?.trim() === '在下方新建记录'
      )!;
      insertBtn.click();
      await vi.waitFor(() => {
        expect(addRowSpy).toHaveBeenCalledTimes(1);
      });
      expect(addRowSpy).toHaveBeenCalledWith({
        containerId: 'tbl_board_menu_align',
        afterRowId: 'st_doing_0',
        cells: { c2: 'st_doing' },
      });

      // 等 reloadBoard 刷新完毕后再测试按钮打开 + Esc 关闭与焦点归还
      await new Promise(resolve => setTimeout(resolve, 20));
      await nextTick();
      const menuBtn = host.querySelector<HTMLButtonElement>('[data-board-card-menu="st_doing_0"]')!;
      expect(menuBtn).not.toBeNull();
      menuBtn.click();
      await nextTick();
      expect(menuBtn.getAttribute('aria-expanded')).toBe('true');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      await nextTick();
      expect(menuBtn.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(menuBtn);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('拖放卡片结束后焦点回到看板内容区，紧接着按 Cmd+Z 撤销这次移动', async () => {
    let rows: Array<{ rowId: string; version: number; cells: Record<string, string | null> }> = [
      { rowId: 'r_todo', version: 1, cells: { c0: '待办卡片', c2: 'st_todo' } },
    ];
    const source: BaseRowWindowSource = {
      async groups() {
        return {
          groups: [
            { key: 'st_todo', count: rows.filter(row => row.cells.c2 === 'st_todo').length },
            { key: 'st_doing', count: rows.filter(row => row.cells.c2 === 'st_doing').length },
          ],
          version: { dataRevision: rows.length, definitionRevision: 1, orderRevision: 1 },
        };
      },
      async readWindow(req) {
        const key = req.group?.key ?? null;
        const matched = rows.filter(row => (row.cells.c2 ?? null) === key);
        const start = req.window.kind === 'range' ? req.window.start : 0;
        return {
          start,
          rows: matched.slice(start, start + req.window.limit).map(row => ({ ...row })),
          nextCursor: null,
        };
      },
      async count() {
        return rows.length;
      },
      async locate(_query, rowId) {
        const index = rows.findIndex(row => row.rowId === rowId);
        return index < 0 ? null : index;
      },
      subscribe() {
        return () => {};
      },
      async writeCell(req) {
        const hit = rows.find(row => row.rowId === req.rowId);
        if (!hit) return { ok: false, code: 'not_found', message: 'not found' };
        hit.version += 1;
        hit.cells = { ...hit.cells, [req.columnId]: req.value as string | null };
        return { ok: true, result: { rowId: hit.rowId, columnId: req.columnId, version: hit.version } };
      },
      operations: {
        async addRow() { return { ok: false, code: 'unsupported', message: 'stub' }; },
        async deleteRow() { return { ok: false, code: 'unsupported', message: 'stub' }; },
        async moveRow() { return { ok: false, code: 'unsupported', message: 'stub' }; },
        async writeCells() { return { ok: false, code: 'unsupported', message: 'stub', cells: [] }; },
        async saveViewColumns() { return { ok: false, code: 'unsupported', message: 'stub' }; },
        async moveBoardCard(req) {
          const index = rows.findIndex(row => row.rowId === req.rowId);
          if (index < 0) return { ok: false, code: 'not_found', message: 'not found' };
          const target = rows[index]!;
          if (target.version !== req.expectedVersion) {
            return { ok: false, code: 'version_conflict', message: '行版本已变化。' };
          }
          const updated = {
            ...target,
            version: target.version + 1,
            cells: { ...target.cells, [req.columnId]: req.value as string | null },
          };
          const rest = rows.filter(row => row.rowId !== req.rowId);
          if (req.afterRowId === null) rows = [updated, ...rest];
          else {
            const pos = rest.findIndex(row => row.rowId === req.afterRowId);
            if (pos < 0) return { ok: false, code: 'record_unavailable', message: '前一行不可用。' };
            rest.splice(pos + 1, 0, updated);
            rows = rest;
          }
          return { ok: true, result: { rowId: updated.rowId, version: updated.version } };
        },
      },
    };
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      {
        id: 'c2',
        label: '状态',
        type: 'status',
        width: 120,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        ],
      },
    ];
    const boardRef = shallowRef<BaseBoardExposedHandle | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          ref: inst => {
            boardRef.value = inst as BaseBoardExposedHandle | null;
          },
          titleColumnId: 'c0',
          table: { source, containerId: 'tbl_board_drag_focus', columnIds: columns.map(c => c.id), sorts: [] },
          columns,
          groupColumnId: 'c2',
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });
    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(520);
      const makeRect = (left: number, top: number, width: number, height: number) => ({
        left, top, right: left + width, bottom: top + height, width, height, x: left, y: top,
        toJSON: () => ({}),
      }) as DOMRect;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const laneKey = this.getAttribute('data-board-lane-key');
        if (laneKey === 's:st_todo') return makeRect(0, 0, 200, 500);
        if (laneKey === 's:st_doing') return makeRect(220, 0, 200, 500);
        if (this.getAttribute('data-board-card-row-id')) return makeRect(0, 0, 180, 50);
        if (this.getAttribute('data-board-lane-key') === null) return makeRect(0, 0, 0, 0);
        return makeRect(0, 0, 0, 0);
      });
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-board-card-row-id="r_todo"]')).not.toBeNull();
      });

      const card = host.querySelector<HTMLElement>('[data-board-card-row-id="r_todo"]')!;
      card.focus();
      card.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 20 }));
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 320, clientY: 20 }));
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 320, clientY: 20 }));

      await vi.waitFor(() => {
        expect(rows[0]?.cells.c2).toBe('st_doing');
      });
      const boardSection = host.querySelector<HTMLElement>('[data-base-board="true"]')!;
      expect(document.activeElement).toBe(boardSection);

      boardSection.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })
      );
      await vi.waitFor(() => {
        expect(rows[0]?.cells.c2).toBe('st_todo');
      });
      expect(rows.map(row => row.rowId)).toEqual(['r_todo']);
      await vi.waitFor(() => {
        expect(boardRef.value?.getUndoState().canRedo).toBe(true);
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});
