// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import type { GridClipboardPayload } from '../functions/gridClipboard';
import { clearTableUndoHistory } from '../orchestration/useTableUndoHistory';
import BaseGrid from './BaseGrid.vue';

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

describe('BaseGrid 行勾选与批量操作条', () => {
  async function mountGrid(rowCount = 30) {
    const adapter = createDevGridFixture({ rows: rowCount, columns: 3, delayMs: 0 });
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 200 },
      { id: 'c1', label: '金额', type: 'number', width: 120 },
      { id: 'c2', label: '备注', type: 'text', width: 160 },
    ];
    const table: BaseGridTableSource = {
      source: adapter.source,
      containerId: adapter.containerId,
      columnIds: adapter.columnIds,
      sorts: [],
    };
    const copiedPayloads: GridClipboardPayload[] = [];
    const deleteBatchSpy = vi.spyOn(adapter.source.operations!, 'deleteRows');
    const restoreBatchSpy = vi.spyOn(adapter.source.operations!, 'restoreRows');

    const host = document.createElement('div');
    host.style.width = '900px';
    host.style.height = '260px';
    document.body.appendChild(host);

    let handle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            handle = inst as InstanceType<typeof BaseGrid> | null;
          },
          table,
          columns,
          clipboardWriter: (payload: GridClipboardPayload) => {
            copiedPayloads.push(payload);
          },
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(260);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);

    app.mount(host);
    await flushUi();

    return {
      host,
      app,
      adapter,
      copiedPayloads,
      deleteBatchSpy,
      restoreBatchSpy,
      getHandle: () => handle!,
      unmount: () => {
        app.unmount();
        host.remove();
        clearTableUndoHistory(adapter.containerId);
        vi.restoreAllMocks();
      },
    };
  }

  function clickRowCheckbox(host: HTMLElement, rowId: string, shiftKey = false): void {
    const input = host.querySelector<HTMLInputElement>(
      `[data-row-select-checkbox="true"][data-row-id="${rowId}"] input[type="checkbox"]`
    );
    expect(input).not.toBeNull();
    if (shiftKey) {
      input!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, shiftKey: true }));
      input!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    } else {
      input!.click();
    }
  }

  it('支持跨滚动窗口多选、Shift 连选、表头全选、批量复制以及批量移入回收站并走原子撤销恢复', async () => {
    const ctx = await mountGrid(30);
    try {
      // 1. 初始无勾选，顶部不出现批量操作条
      expect(ctx.host.querySelector('[data-batch-action-bar="true"]')).toBeNull();

      // 2. 勾选第 0 行后顶部出现“已选 1 条”，再 Shift 连选第 2 行 -> 已选 3 条
      clickRowCheckbox(ctx.host, 'r0');
      await flushUi();
      expect(ctx.host.querySelector('[data-batch-selected-count="true"]')?.textContent?.trim()).toBe(
        '已选 1 条'
      );

      clickRowCheckbox(ctx.host, 'r2', true);
      await flushUi();
      expect(ctx.host.querySelector('[data-batch-selected-count="true"]')?.textContent?.trim()).toBe(
        '已选 3 条'
      );
      expect(ctx.getHandle().getCheckedRowSelection().selectedIds).toEqual(['r0', 'r1', 'r2']);

      // 3. 滚到表尾（r0..r2 滚出可视窗口）再勾选 r29 -> 跨窗口共选 4 条
      ctx.getHandle().scrollToRow(29);
      await flushUi();
      clickRowCheckbox(ctx.host, 'r29');
      await flushUi();
      expect(ctx.host.querySelector('[data-batch-selected-count="true"]')?.textContent?.trim()).toBe(
        '已选 4 条'
      );
      expect(ctx.getHandle().getCheckedRowSelection().selectedIds).toEqual([
        'r0',
        'r1',
        'r2',
        'r29',
      ]);

      // 4. 点击批量条“复制”：跨窗口拉齐 4 行并写出 TSV 与 HTML
      ctx.host.querySelector<HTMLButtonElement>('[data-batch-action="copy"]')?.click();
      await flushUi();
      expect(ctx.copiedPayloads).toHaveLength(1);
      expect(ctx.copiedPayloads[0].text.split('\n')).toHaveLength(4);
      expect(ctx.copiedPayloads[0].html).toContain('<table');

      // 5. 点击批量条“移入回收站”：一次原子 deleteRows，进入撤销栈；撤销走一次原子 restoreRows
      ctx.host.querySelector<HTMLButtonElement>('[data-batch-action="delete"]')?.click();
      await flushUi();
      expect(ctx.deleteBatchSpy).toHaveBeenCalledTimes(1);
      expect(ctx.deleteBatchSpy.mock.calls[0]?.[0].rows.map(r => r.rowId)).toEqual([
        'r0',
        'r1',
        'r2',
        'r29',
      ]);
      expect(ctx.host.querySelector('[data-batch-action-bar="true"]')).toBeNull();
      expect(ctx.getHandle().getTotalRecordCount()).toBe(26);

      // 撤销批量删除 -> 一次原子 restoreRows 恢复全部 4 行
      const undoRes = await ctx.getHandle().undo();
      await flushUi();
      expect(undoRes.appliedCount).toBe(4);
      expect(ctx.restoreBatchSpy).toHaveBeenCalledTimes(1);
      expect(ctx.getHandle().getTotalRecordCount()).toBe(30);

      // 6. 表头全选当前视图（含屏外所有 30 行），取消勾选其中 1 行变成 29 条，再点全选回到 30 条，再点清空
      const selectAllInput = ctx.host.querySelector<HTMLInputElement>(
        '[data-row-select-all="true"] input[type="checkbox"]'
      );
      expect(selectAllInput).not.toBeNull();
      selectAllInput!.click();
      await flushUi();
      expect(ctx.host.querySelector('[data-batch-selected-count="true"]')?.textContent?.trim()).toBe(
        '已选 30 条'
      );

      // 撤销后视口已回到恢复的第一行。
      ctx.getHandle().scrollToRow(29);
      await flushUi();
      clickRowCheckbox(ctx.host, 'r29');
      await flushUi();
      expect(ctx.host.querySelector('[data-batch-selected-count="true"]')?.textContent?.trim()).toBe(
        '已选 29 条'
      );

      selectAllInput!.click();
      await flushUi();
      expect(ctx.host.querySelector('[data-batch-selected-count="true"]')?.textContent?.trim()).toBe(
        '已选 30 条'
      );

      selectAllInput!.click();
      await flushUi();
      expect(ctx.host.querySelector('[data-batch-action-bar="true"]')).toBeNull();
    } finally {
      ctx.unmount();
    }
  });
});
