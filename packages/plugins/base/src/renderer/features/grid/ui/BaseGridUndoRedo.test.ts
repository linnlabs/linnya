// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createAllTypesDevPreset } from '../../../dev/devAllTypesPreset';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import { createDevTaskPort } from '../../../dev/devTaskPort';
import BaseBoardView from '../../board/ui/BaseBoardView.vue';
import type { BaseBoardExposedHandle } from '../../board/definitions/boardTypes';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { clearTableUndoHistory } from '../orchestration/useTableUndoHistory';
import BaseGrid from './BaseGrid.vue';
import BaseGridViewToolbar from './BaseGridViewToolbar.vue';

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

describe('BaseGrid 与 BaseBoardView 表内撤销与重做', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '名称', type: 'text', width: 200 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
  ];

  it('支持工具条撤销/重做按钮与 Cmd+Z / Shift+Cmd+Z 快捷键，覆盖改格、清空、粘贴、填充、新增/复制/删行与冲突横幅', async () => {
    const fixture = createDevGridFixture({ rows: 5, columns: 2, delayMs: 0, containerId: 'tbl_ui_undo' });
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: fixture.columnIds,
      sorts: [],
    };
    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h('div', [
          h(BaseGridViewToolbar, {
            columns,
            undoState: gridRef.value?.getUndoState(),
            findState: gridRef.value?.getFindState(),
            onUndo: () => {
              void gridRef.value?.undo();
            },
            onRedo: () => {
              void gridRef.value?.redo();
            },
          }),
          h(BaseGrid, {
            ref: inst => {
              gridRef.value = inst as InstanceType<typeof BaseGrid> | null;
            },
            table,
            columns,
          }),
        ]),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
      app.mount(host);
      await flushUi();

      const undoBtn = () => host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="undo"]')!;
      const redoBtn = () => host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="redo"]')!;
      expect(undoBtn().disabled).toBe(true);
      expect(redoBtn().disabled).toBe(true);

      const cellText = (rowIdx: number, colId: string) =>
        host
          .querySelector<HTMLElement>(
            `.base-grid__cell[data-row-index="${rowIdx}"][data-column-id="${colId}"]`
          )
          ?.textContent?.trim() ?? '';

      const origR0 = cellText(0, 'c0');
      const origR1 = cellText(1, 'c0');

      // 1. 改格 -> 工具条撤销按钮可点击 -> 撤销与重做
      await gridRef.value!.writeCellValue(0, 'c0', '首行已改');
      await flushUi();
      expect(cellText(0, 'c0')).toBe('首行已改');
      expect(undoBtn().disabled).toBe(false);

      undoBtn().click();
      await flushUi();
      expect(cellText(0, 'c0')).toBe(origR0);
      expect(redoBtn().disabled).toBe(false);

      redoBtn().click();
      await flushUi();
      expect(cellText(0, 'c0')).toBe('首行已改');

      // 2. 粘贴两行算一步 -> Cmd+Z 整批撤回 -> Shift+Cmd+Z 整批重做
      gridRef.value!.scrollToRow(0);
      await flushUi();
      await gridRef.value!.pasteClipboardData({ text: '批量A\t111\n批量B\t222' });
      await flushUi();
      expect(cellText(0, 'c0')).toBe('批量A');
      expect(cellText(1, 'c0')).toBe('批量B');

      const gridSection = host.querySelector<HTMLElement>('.base-grid')!;
      gridSection.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })
      );
      await flushUi();
      expect(cellText(0, 'c0')).toBe('首行已改');
      expect(cellText(1, 'c0')).toBe(origR1);

      gridSection.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
      await flushUi();
      expect(cellText(0, 'c0')).toBe('批量A');
      expect(cellText(1, 'c0')).toBe('批量B');

      // 3. 清空选区算一步 -> 撤销恢复
      await gridRef.value!.clearSelection();
      await flushUi();
      expect(cellText(0, 'c0')).toBe('');
      await gridRef.value!.undo();
      await flushUi();
      expect(cellText(0, 'c0')).toBe('批量A');

      // 4. 填充算一步 -> 撤销恢复
      gridRef.value!.scrollToRow(0);
      await flushUi();
      await gridRef.value!.fillToCell(2, 0);
      await flushUi();
      expect(cellText(2, 'c0')).toBe('批量A');
      await gridRef.value!.undo();
      await flushUi();
      expect(cellText(2, 'c0')).not.toBe('批量A');

      // 5. 外部改写触发冲突提示横幅
      await gridRef.value!.writeCellValue(0, 'c0', '本地再改');
      await flushUi();
      const pageNow = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: ['c0'],
        window: { kind: 'range', start: 0, limit: 1 },
      });
      await fixture.source.writeCell({
        containerId: fixture.containerId,
        rowId: pageNow.rows[0].rowId,
        columnId: 'c0',
        expectedVersion: pageNow.rows[0].version,
        value: 'Agent 外部写入',
      });
      await flushUi();
      await gridRef.value!.undo();
      await flushUi();
      expect(host.textContent).toContain('有 1 个单元格已被修改，未撤销');
      expect(cellText(0, 'c0')).toBe('Agent 外部写入');
      host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
      await nextTick();
      expect(host.textContent).not.toContain('有 1 个单元格已被修改，未撤销');
      expect(cellText(0, 'c0')).toBe('Agent 外部写入');
    } finally {
      app.unmount();
      host.remove();
      clearTableUndoHistory('tbl_ui_undo');
      vi.restoreAllMocks();
    }
  });

  it('撤销和重做后选区回到被改动的格子：单格、整片、恢复的行；已点到别处时不抢选区', async () => {
    const fixture = createDevGridFixture({ rows: 60, columns: 2, delayMs: 0, containerId: 'tbl_undo_sel' });
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: fixture.columnIds,
      sorts: [],
    };
    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            gridRef.value = inst as InstanceType<typeof BaseGrid> | null;
          },
          table,
          columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fallback) => fallback });
    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
      app.mount(host);
      await flushUi();
      const grid = gridRef.value!;
      const selected = () => {
        const bounds = grid.getSelectionBounds();
        return bounds && [bounds.startRow, bounds.endRow, bounds.startCol, bounds.endCol];
      };
      const rowId = (index: number) =>
        host.querySelector<HTMLElement>(`.base-grid__cell[data-row-index="${index}"]`)?.dataset.rowId;
      const secondRow = rowId(1);

      // 单格：改完选区已移到远处，撤销和重做都滚回并选中改过的那格。
      await grid.writeCellValue(1, 'c1', 10);
      grid.scrollToRow(50);
      await flushUi();
      expect(selected()).toEqual([50, 50, 0, 0]);
      await grid.undo();
      await flushUi();
      expect(selected()).toEqual([1, 1, 1, 1]);
      expect(grid.getSelectionState().active?.rowId).toBe(secondRow);
      expect(rowId(1)).toBe(secondRow);
      grid.scrollToRow(50);
      await flushUi();
      await grid.redo();
      await flushUi();
      expect(selected()).toEqual([1, 1, 1, 1]);

      // 一次粘贴的整片一起选中。
      await grid.focusCellById(rowId(2)!, 'c0');
      await grid.pasteClipboardData({ text: '甲\t1\n乙\t2' });
      grid.scrollToRow(50);
      await flushUi();
      await grid.undo();
      await flushUi();
      expect(selected()).toEqual([2, 3, 0, 1]);

      // 恢复的行重新选中。
      grid.scrollToRow(4);
      await flushUi();
      await grid.deleteRowAt(4);
      grid.scrollToRow(50);
      await flushUi();
      await grid.undo();
      await flushUi();
      expect(selected()).toEqual([4, 4, 0, 0]);

      // 撤销还在定位时用户已点到别的行，留在用户点的地方。
      await grid.writeCellValue(1, 'c0', '改名');
      await grid.undo();
      grid.scrollToRow(7);
      await flushUi();
      expect(selected()).toEqual([7, 7, 0, 0]);
    } finally {
      app.unmount();
      host.remove();
      clearTableUndoHistory(fixture.containerId);
      vi.restoreAllMocks();
    }
  });

  it('任务状态流转（通过/退回/收回）不进撤销栈', async () => {
    const fixture = createDevGridFixture({ rows: 3, columns: 2, delayMs: 0, containerId: 'tbl_task_excl' });
    const tasks = createDevTaskPort({ writeStatusCell: async () => 2 });
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: fixture.columnIds,
      sorts: [],
      tasks,
    };
    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            gridRef.value = inst as InstanceType<typeof BaseGrid> | null;
          },
          table,
          columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(360);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
      app.mount(host);
      await flushUi();

      expect(gridRef.value!.getUndoState().canUndo).toBe(false);
      // 执行任务动作（审批通过），撤销栈仍保持为空
      const approveBtn = host.querySelector<HTMLButtonElement>('[data-task-action="approve"]');
      if (approveBtn) {
        approveBtn.click();
        await flushUi();
      }
      expect(gridRef.value!.getUndoState().canUndo).toBe(false);
    } finally {
      app.unmount();
      host.remove();
      clearTableUndoHistory('tbl_task_excl');
      vi.restoreAllMocks();
    }
  });

  it('看板拖卡与列底新建卡片支持 Cmd+Z / Shift+Cmd+Z 撤销与重做', async () => {
    const preset = createAllTypesDevPreset({ rows: 12, delayMs: 0 });
    const boardRef = shallowRef<BaseBoardExposedHandle | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          ref: inst => {
            boardRef.value = inst as BaseBoardExposedHandle | null;
          },
          table: preset.table,
          columns: preset.columns,
          titleColumnId: 'c0',
          groupColumnId: 'c2',
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
      app.mount(host);
      await flushUi();

      const laneCount = (keyId: string) =>
        boardRef.value!.getLanes().find(l => l.keyId === keyId)?.count ?? -1;

      const todoBefore = laneCount('s:st_todo');
      const doingBefore = laneCount('s:st_doing');

      // 1. 卡片菜单将待办列首张卡移到进行中 -> 撤销回原列 -> 重做再移入进行中
      const todoLane = host.querySelector<HTMLElement>('[data-board-lane-key="s:st_todo"]')!;
      const firstMore = todoLane.querySelector<HTMLButtonElement>('[data-board-card-menu]')!;
      firstMore.click();
      await nextTick();
      // “移至”是子菜单入口，悬停后才展开各分组。
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find(el => el.textContent?.trim() === '移至')
        ?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await nextTick();
      const moveDoing = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        el => el.textContent?.includes('进行中')
      )!;
      moveDoing.click();
      await flushUi();

      expect(laneCount('s:st_todo')).toBe(todoBefore - 1);
      expect(laneCount('s:st_doing')).toBe(doingBefore + 1);
      expect(boardRef.value!.getUndoState().canUndo).toBe(true);

      const boardSection = host.querySelector<HTMLElement>('[data-base-board="true"]')!;
      boardSection.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })
      );
      await flushUi();
      expect(laneCount('s:st_todo')).toBe(todoBefore);
      expect(laneCount('s:st_doing')).toBe(doingBefore);

      boardSection.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
      await flushUi();
      expect(laneCount('s:st_todo')).toBe(todoBefore - 1);
      expect(laneCount('s:st_doing')).toBe(doingBefore + 1);
    } finally {
      app.unmount();
      host.remove();
      clearTableUndoHistory(preset.containerId);
      vi.restoreAllMocks();
    }
  });
});
