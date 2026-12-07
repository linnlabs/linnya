// @vitest-environment jsdom
import { BOARD_CLASSES } from '@linnya/renderer-ui';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../../grid';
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
  it('renders BOARD_CLASSES lanes with unset first, virtualizes large lanes, supports arrow/Enter keyboard nav and card move menu', async () => {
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

      // 空值列排最前且带 laneUnset 类；2000 行的“待办”列只虚拟挂载少量卡片。
      const laneEls = Array.from(host.querySelectorAll<HTMLElement>(`.${BOARD_CLASSES.lane}`));
      expect(laneEls[0].classList.contains(BOARD_CLASSES.laneUnset)).toBe(true);
      expect(laneEls[1].querySelector('[data-board-lane-count]')?.textContent?.trim()).toBe('2000');
      const todoMountedCards = laneEls[1].querySelectorAll(`.${BOARD_CLASSES.card}`);
      expect(todoMountedCards.length).toBeGreaterThan(0);
      expect(todoMountedCards.length).toBeLessThan(30);

      // 键盘方向键导航：下移到同列第 2 张、右移到“待办”列、回车打开详情。
      const firstCard = host.querySelector<HTMLElement>('[data-board-card-row-id="unset_0"]')!;
      firstCard.focus();
      firstCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await nextTick();
      expect((document.activeElement as HTMLElement | null)?.dataset.boardCardRowId).toBe('unset_1');

      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
      );
      await nextTick();
      expect((document.activeElement as HTMLElement | null)?.dataset.boardCardRowId).toBe(
        'st_todo_1'
      );

      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
      await nextTick();
      expect(openedDetails).toEqual(['st_todo_1']);

      // 卡片菜单“移到「进行中」”触发单格写入。
      host.querySelector<HTMLButtonElement>('[data-board-card-menu="unset_0"]')?.click();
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

  it('hides empty-value fields on cards, caps 11 fields with overflow hint, and sizes slot height accordingly', async () => {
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
          groups: [{ key: 'st_todo', count: 2 }],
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
          ],
          nextCursor: null,
        };
      },
      async count() {
        return 2;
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
      });

      const fullCard = host.querySelector<HTMLElement>('[data-board-card-row-id="r_full"]')!;
      expect(fullCard.querySelectorAll('[data-board-card-field]')).toHaveLength(6);
      expect(fullCard.querySelector('[data-board-card-more]')?.textContent?.trim()).toBe('还有 5 项');

      const sparseCard = host.querySelector<HTMLElement>('[data-board-card-row-id="r_sparse"]')!;
      expect(sparseCard.querySelectorAll('[data-board-card-field]')).toHaveLength(2);
      expect(sparseCard.querySelector('[data-board-card-more]')).toBeNull();

      // 槽位高度为 11 字段配置（6 字段 + 省略行）预留足够空间，不被固定截断。
      const slot = fullCard.closest<HTMLElement>('.base-board__card-slot')!;
      expect(Number.parseInt(slot.style.height, 10)).toBeGreaterThanOrEqual(220);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});
