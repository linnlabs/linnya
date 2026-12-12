// @vitest-environment jsdom
import type { BaseSetColumnReceipt, BaseSetColumnRequest, BaseRowWindowSource } from '@plugin/base/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function stubViewportGeometry(width = 960, height = 420) {
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON: () => ({}),
      };
    }),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

describe('BaseGrid 批量设值与单步撤销', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('批量操作条「修改…」写入并整步撤销；冲突指出具体行名；任务状态列返回 task_action_required 时给出可读提示', async () => {
    cleanups.push(stubViewportGeometry());

    const fixture = createDevGridFixture({ rows: 5, columns: 4, delayMs: 0 });
    const origSet = fixture.source.operations!.setColumnValues!;
    const calls: BaseSetColumnRequest[] = [];
    let forceMode: 'normal' | 'conflict' | 'task_action_required' = 'normal';

    const wrappedSource: BaseRowWindowSource = {
      ...fixture.source,
      operations: {
        ...fixture.source.operations!,
        async setColumnValues(req): Promise<BaseSetColumnReceipt> {
          calls.push(req);
          if (forceMode === 'task_action_required') {
            return {
              ok: false,
              code: 'task_action_required',
              message: '任务状态必须通过任务动作推进。',
            };
          }
          if (forceMode === 'conflict') {
            return {
              ok: false,
              code: 'version_conflict',
              message: '版本冲突',
              rowId: req.rows[1]?.rowId,
            };
          }
          return origSet(req);
        },
      },
    };

    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 200 },
      { id: 'c1', label: '预算', type: 'number', width: 140 },
      {
        id: 'c2',
        label: '状态',
        type: 'status',
        width: 140,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_done', name: '已完成', category: 'done', color: 'green' },
        ],
      },
      { id: 'c3', label: '封面', type: 'image', width: 120 },
    ];

    const table: BaseGridTableSource = {
      source: wrappedSource,
      containerId: fixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    };

    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const app = createApp({
      render: () => h(BaseGrid, { ref: gridRef, table, columns }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelectorAll('.base-grid__row').length).toBeGreaterThanOrEqual(3);
    });

    // 勾选第 0、1、2 行
    for (const idx of [0, 1, 2]) {
      const cb = host.querySelector<HTMLInputElement>(
        `.base-grid__row[data-row-index="${idx}"] [data-row-select-checkbox="true"] input`
      );
      expect(cb).not.toBeNull();
      cb!.click();
    }
    await nextTick();

    // 批量操作条出现「修改…」按钮
    const editBtn = host.querySelector<HTMLButtonElement>('[data-batch-action="edit"]');
    expect(editBtn).not.toBeNull();
    editBtn!.click();
    await nextTick();

    expect(document.querySelector('[data-batch-edit-dialog="true"]')).not.toBeNull();

    // 1. 正常通过 exposed 批量修改数字列 c1 = 999，然后整步撤销恢复原值
    const origPage = await wrappedSource.readWindow({
      containerId: fixture.containerId,
      sorts: [],
      columnIds: ['c0', 'c1'],
      window: { kind: 'range', start: 0, limit: 3 },
    });
    const prevValues = origPage.rows.map(r => r.cells.c1);

    const ok = await gridRef.value!.batchSetCheckedColumnValues('c1', 999);
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].columnId).toBe('c1');
    expect(calls[0].value).toBe(999);
    expect(calls[0].rows).toHaveLength(3);

    const afterWrite = await wrappedSource.readWindow({
      containerId: fixture.containerId,
      sorts: [],
      columnIds: ['c1'],
      window: { kind: 'range', start: 0, limit: 3 },
    });
    expect(afterWrite.rows.map(r => r.cells.c1)).toEqual([999, 999, 999]);

    // 单步撤销恢复所有 3 行各自原值
    const undoRes = await gridRef.value!.undo();
    expect(undoRes.performed).toBe(true);
    const afterUndo = await wrappedSource.readWindow({
      containerId: fixture.containerId,
      sorts: [],
      columnIds: ['c1'],
      window: { kind: 'range', start: 0, limit: 3 },
    });
    expect(afterUndo.rows.map(r => r.cells.c1)).toEqual(prevValues);

    // 2. 冲突时提示具体行名，整批未写
    forceMode = 'conflict';
    editBtn!.click();
    await nextTick();
    const conflictOk = await gridRef.value!.batchSetCheckedColumnValues('c1', 777);
    expect(conflictOk).toBe(false);
    await nextTick();
    const errText = document.querySelector('[data-batch-edit-error="true"]')?.textContent ?? '';
    expect(errText).toContain(String(origPage.rows[1].cells.c0));
    expect(errText).toContain('整批未写入');

    // 3. 任务状态列返回 task_action_required 时给出可读提示
    forceMode = 'task_action_required';
    const taskOk = await gridRef.value!.batchSetCheckedColumnValues('c2', 'st_done');
    expect(taskOk).toBe(false);
    await nextTick();
    const taskErrText = document.querySelector('[data-batch-edit-error="true"]')?.textContent ?? '';
    expect(taskErrText).toContain('不支持批量修改任务状态');
  });

  it('勾选超过 500 行时在弹窗中明示分批并按 500 行分批调用 setColumnValues，且支持整步撤销', async () => {
    cleanups.push(stubViewportGeometry());

    const fixture = createDevGridFixture({ rows: 520, columns: 2, delayMs: 0 });
    const origSet = fixture.source.operations!.setColumnValues!;
    const batchSizes: number[] = [];

    const wrappedSource: BaseRowWindowSource = {
      ...fixture.source,
      operations: {
        ...fixture.source.operations!,
        async setColumnValues(req) {
          batchSizes.push(req.rows.length);
          return origSet(req);
        },
      },
    };

    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 200 },
      { id: 'c1', label: '金额', type: 'number', width: 140 },
    ];
    const table: BaseGridTableSource = {
      source: wrappedSource,
      containerId: fixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    };

    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const app = createApp({
      render: () => h(BaseGrid, { ref: gridRef, table, columns }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-record-count="true"]')?.getAttribute('data-record-count')).toBe('520');
    });

    // 全选 520 行
    gridRef.value!.toggleSelectAllRows();
    await nextTick();

    host.querySelector<HTMLButtonElement>('[data-batch-action="edit"]')!.click();
    await nextTick();

    const chunkNotice = document.querySelector('[data-batch-edit-chunk-notice="true"]')?.textContent ?? '';
    expect(chunkNotice).toContain('520');
    expect(chunkNotice).toContain('500');
    expect(chunkNotice).toContain('2');

    const ok = await gridRef.value!.batchSetCheckedColumnValues('c1', 888);
    expect(ok).toBe(true);
    expect(batchSizes).toEqual([500, 20]);

    // 单步撤销 520 行（内部自动按 500 + 20 切块写回）
    const undoRes = await gridRef.value!.undo();
    expect(undoRes.performed).toBe(true);
    expect(undoRes.appliedCount).toBe(520);
  });
});
