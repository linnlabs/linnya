import type { JsonValue } from '@app/schemas';
import { effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import { useGridEditController } from './useGridEditController';
import {
  clearTableUndoHistory,
  hasTableUndoHistory,
  useTableUndoHistory,
} from './useTableUndoHistory';

describe('useTableUndoHistory', () => {
  it('支持单格连续改写、批量写入、粘贴追加、新增/复制行、删行、行拖序和看板拖卡的撤销与重做', async () => {
    const fixture = createDevGridFixture({ rows: 5, columns: 3, delayMs: 0 });
    const containerId = ref(fixture.containerId);
    const source = ref(fixture.source);

    async function readRow(rowId: string) {
      const idx = await fixture.source.locate({ containerId: fixture.containerId, sorts: [] }, rowId);
      if (idx === null) return null;
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: fixture.columnIds,
        window: { kind: 'range', start: idx, limit: 1 },
      });
      return page.rows[0] ?? null;
    }

    async function readAllRowIds() {
      const count = await fixture.source.count({ containerId: fixture.containerId, sorts: [] });
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: [fixture.columnIds[0]],
        window: { kind: 'range', start: 0, limit: count },
      });
      return page.rows.map(r => r.rowId);
    }

    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId, source }))!;

    try {
      // 1. 同一行连续两次改格（版本 1 -> 2 -> 3），连续撤销与重做均不误报冲突
      const r0Initial = (await readRow('r0'))!;
      const w1 = await fixture.source.writeCell({
        containerId: fixture.containerId,
        rowId: 'r0',
        columnId: 'c0',
        expectedVersion: r0Initial.version,
        value: '第一次编辑',
      });
      expect(w1.ok).toBe(true);
      if (!w1.ok) throw new Error('w1 failed');
      history.recordStep({
        kind: 'cellWrites',
        cells: [
          {
            rowId: 'r0',
            columnId: 'c0',
            beforeValue: r0Initial.cells.c0 ?? null,
            afterValue: '第一次编辑',
            baseVersion: r0Initial.version,
            version: w1.result.version,
          },
        ],
      });

      const w2 = await fixture.source.writeCell({
        containerId: fixture.containerId,
        rowId: 'r0',
        columnId: 'c0',
        expectedVersion: w1.result.version,
        value: '第二次编辑',
      });
      expect(w2.ok).toBe(true);
      if (!w2.ok) throw new Error('w2 failed');
      history.recordStep({
        kind: 'cellWrites',
        cells: [
          {
            rowId: 'r0',
            columnId: 'c0',
            beforeValue: '第一次编辑',
            afterValue: '第二次编辑',
            baseVersion: w1.result.version,
            version: w2.result.version,
          },
        ],
      });

      await history.undo();
      expect((await readRow('r0'))?.cells.c0).toBe('第一次编辑');
      await history.undo();
      expect((await readRow('r0'))?.cells.c0).toBe(r0Initial.cells.c0);
      await history.redo();
      expect((await readRow('r0'))?.cells.c0).toBe('第一次编辑');
      await history.redo();
      expect((await readRow('r0'))?.cells.c0).toBe('第二次编辑');

      // 2. 新增行 + 撤销（移入回收站）+ 重做（恢复）
      const added = await fixture.source.operations!.addRow({
        containerId: fixture.containerId,
        afterRowId: 'r0',
      });
      expect(added.ok).toBe(true);
      if (!added.ok) throw new Error('add failed');
      history.recordStep({
        kind: 'addRows',
        rows: [{ rowId: added.result.rowId, baseVersion: 0, version: added.result.version }],
      });
      expect(await readAllRowIds()).toContain(added.result.rowId);

      await history.undo();
      expect(await readAllRowIds()).not.toContain(added.result.rowId);
      await history.redo();
      expect(await readAllRowIds()).toContain(added.result.rowId);

      // 3. 复制一行 + 撤销 + 重做
      const r1Now = (await readRow('r1'))!;
      const dup = await fixture.source.operations!.duplicateRow!({
        containerId: fixture.containerId,
        rowId: 'r1',
        expectedVersion: r1Now.version,
      });
      expect(dup.ok).toBe(true);
      if (!dup.ok) throw new Error('dup failed');
      history.recordStep({
        kind: 'addRows',
        rows: [{ rowId: dup.result.rowId, baseVersion: 0, version: dup.result.version }],
      });
      expect(await readAllRowIds()).toContain(dup.result.rowId);
      await history.undo();
      expect(await readAllRowIds()).not.toContain(dup.result.rowId);
      await history.redo();
      expect(await readAllRowIds()).toContain(dup.result.rowId);

      // 4. 多行删除 + 撤销恢复 + 重做再删
      const r2Now = (await readRow('r2'))!;
      const r3Now = (await readRow('r3'))!;
      const del = await fixture.source.operations!.deleteRows!({
        containerId: fixture.containerId,
        rows: [
          { rowId: 'r2', expectedVersion: r2Now.version },
          { rowId: 'r3', expectedVersion: r3Now.version },
        ],
      });
      expect(del.ok).toBe(true);
      if (!del.ok) throw new Error('del failed');
      history.recordStep({
        kind: 'deleteRows',
        rows: [
          { rowId: 'r2', baseVersion: r2Now.version, version: del.result[0].version },
          { rowId: 'r3', baseVersion: r3Now.version, version: del.result[1].version },
        ],
      });
      expect(await readAllRowIds()).not.toContain('r2');
      expect(await readAllRowIds()).not.toContain('r3');
      await history.undo();
      expect(await readAllRowIds()).toContain('r2');
      expect(await readAllRowIds()).toContain('r3');
      await history.redo();
      expect(await readAllRowIds()).not.toContain('r2');
      expect(await readAllRowIds()).not.toContain('r3');

      // 5. 行拖序 + 撤销恢复原顺序 + 重做再移动
      const beforeOrder = await readAllRowIds();
      const targetRowId = beforeOrder[1];
      const targetRow = (await readRow(targetRowId))!;
      const lastRowId = beforeOrder[beforeOrder.length - 1];
      const moved = await fixture.source.operations!.moveRows!({
        containerId: fixture.containerId,
        rows: [{ rowId: targetRowId, expectedVersion: targetRow.version }],
        afterRowId: lastRowId,
      });
      expect(moved.ok).toBe(true);
      if (!moved.ok) throw new Error('move failed');
      history.recordStep({
        kind: 'moveRows',
        rows: [{ rowId: targetRowId, baseVersion: targetRow.version, version: moved.result[0].version }],
        previousAfterRowId: beforeOrder[0],
        nextAfterRowId: lastRowId,
      });
      const afterMoveOrder = await readAllRowIds();
      expect(afterMoveOrder[afterMoveOrder.length - 1]).toBe(targetRowId);
      await history.undo();
      expect(await readAllRowIds()).toEqual(beforeOrder);
      await history.redo();
      expect(await readAllRowIds()).toEqual(afterMoveOrder);

      // 6. 撤销后再产生新编辑会清空重做栈
      await history.undo();
      expect(history.toolbarState.value.canRedo).toBe(true);
      const r4Now = (await readRow('r4'))!;
      const wNew = await fixture.source.writeCell({
        containerId: fixture.containerId,
        rowId: 'r4',
        columnId: 'c0',
        expectedVersion: r4Now.version,
        value: '分叉新编辑',
      });
      expect(wNew.ok).toBe(true);
      if (!wNew.ok) throw new Error('wNew failed');
      history.recordStep({
        kind: 'cellWrites',
        cells: [
          {
            rowId: 'r4',
            columnId: 'c0',
            beforeValue: r4Now.cells.c0 ?? null,
            afterValue: '分叉新编辑',
            baseVersion: r4Now.version,
            version: wNew.result.version,
          },
        ],
      });
      expect(history.toolbarState.value.canRedo).toBe(false);
    } finally {
      scope.stop();
      clearTableUndoHistory(fixture.containerId);
    }
  });

  it('版本冲突跳过：批量粘贴后外部修改其中一行时跳过该行并提示“有 N 个单元格已被修改，未撤销”，不强行覆盖', async () => {
    const fixture = createDevGridFixture({ rows: 4, columns: 3, delayMs: 0 });
    const containerId = ref(fixture.containerId);
    const source = ref(fixture.source);

    async function readRow(rowId: string) {
      const idx = await fixture.source.locate({ containerId: fixture.containerId, sorts: [] }, rowId);
      if (idx === null) return null;
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: fixture.columnIds,
        window: { kind: 'range', start: idx, limit: 1 },
      });
      return page.rows[0] ?? null;
    }

    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId, source }))!;

    try {
      const r0 = (await readRow('r0'))!;
      const r1 = (await readRow('r1'))!;
      const r2 = (await readRow('r2'))!;

      // 一次粘贴写入 3 行 × 2 列（6 格，算 1 步）
      const batch = await fixture.source.operations!.writeCells({
        containerId: fixture.containerId,
        cells: [
          { rowId: 'r0', columnId: 'c0', expectedVersion: r0.version, value: '粘贴0' },
          { rowId: 'r0', columnId: 'c1', expectedVersion: r0.version, value: 100 },
          { rowId: 'r1', columnId: 'c0', expectedVersion: r1.version, value: '粘贴1' },
          { rowId: 'r1', columnId: 'c1', expectedVersion: r1.version, value: 200 },
          { rowId: 'r2', columnId: 'c0', expectedVersion: r2.version, value: '粘贴2' },
          { rowId: 'r2', columnId: 'c1', expectedVersion: r2.version, value: 300 },
        ],
      });
      expect(batch.ok).toBe(true);
      if (!batch.ok) throw new Error('batch failed');

      const oldValues: Record<string, JsonValue> = {
        'r0:c0': r0.cells.c0 ?? null,
        'r0:c1': r0.cells.c1 ?? null,
        'r1:c0': r1.cells.c0 ?? null,
        'r1:c1': r1.cells.c1 ?? null,
        'r2:c0': r2.cells.c0 ?? null,
        'r2:c1': r2.cells.c1 ?? null,
      };
      history.recordStep({
        kind: 'cellWrites',
        cells: batch.result.map(item => ({
          rowId: item.rowId,
          columnId: item.columnId,
          beforeValue: oldValues[`${item.rowId}:${item.columnId}`],
          afterValue: item.value,
          baseVersion: 1,
          version: item.version,
        })),
      });

      // 模拟外部 Agent 修改了 r1（版本 2 -> 3）
      const agentWrite = await fixture.source.writeCell({
        containerId: fixture.containerId,
        rowId: 'r1',
        columnId: 'c0',
        expectedVersion: 2,
        value: 'Agent 刚刚写入的结果',
      });
      expect(agentWrite.ok).toBe(true);

      // 执行撤销：r0 与 r2 正常撤回，r1 的 2 格被跳过且保留 Agent 写入的值
      const res = await history.undo();
      expect(res.appliedCount).toBe(4);
      expect(res.skippedCount).toBe(2);
      expect(res.notice).toBe('有 2 个单元格已被修改，未撤销');
      expect(history.notice.value).toBe('有 2 个单元格已被修改，未撤销');

      expect((await readRow('r0'))?.cells.c0).toBe(r0.cells.c0);
      expect((await readRow('r2'))?.cells.c0).toBe(r2.cells.c0);
      expect((await readRow('r1'))?.cells.c0).toBe('Agent 刚刚写入的结果');
    } finally {
      scope.stop();
      clearTableUndoHistory(fixture.containerId);
    }
  });

  it('支持至少 50 步历史、按表隔离且关闭表后清空内存', async () => {
    const fixtureA = createDevGridFixture({ rows: 2, columns: 2, delayMs: 0, containerId: 'tbl_a' });
    const fixtureB = createDevGridFixture({ rows: 2, columns: 2, delayMs: 0, containerId: 'tbl_b' });

    const scopeA = effectScope();
    const scopeB = effectScope();
    const histA = scopeA.run(() =>
      useTableUndoHistory({ containerId: ref('tbl_a'), source: ref(fixtureA.source) })
    )!;
    const histB = scopeB.run(() =>
      useTableUndoHistory({ containerId: ref('tbl_b'), source: ref(fixtureB.source) })
    )!;

    let ver = 1;
    let prevVal = '初始值';
    for (let i = 1; i <= 55; i += 1) {
      const nextVal = `步骤 ${i}`;
      const res = await fixtureA.source.writeCell({
        containerId: 'tbl_a',
        rowId: 'r0',
        columnId: 'c0',
        expectedVersion: ver,
        value: nextVal,
      });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error('write failed');
      histA.recordStep({
        kind: 'cellWrites',
        cells: [
          {
            rowId: 'r0',
            columnId: 'c0',
            beforeValue: prevVal,
            afterValue: nextVal,
            baseVersion: ver,
            version: res.result.version,
          },
        ],
      });
      ver = res.result.version;
      prevVal = nextVal;
    }

    // 表 B 仍无撤销历史（按表隔离）
    expect(histA.toolbarState.value.canUndo).toBe(true);
    expect(histB.toolbarState.value.canUndo).toBe(false);

    // 连续撤销 55 步全部成功
    for (let i = 0; i < 55; i += 1) {
      const out = await histA.undo();
      expect(out.performed).toBe(true);
    }
    expect(histA.toolbarState.value.canUndo).toBe(false);
    expect(histA.toolbarState.value.canRedo).toBe(true);

    // 切视图（同一表内新挂载第二个消费者再卸载第一个）：撤销历史保留
    const scopeA2 = effectScope();
    scopeA2.run(() =>
      useTableUndoHistory({ containerId: ref('tbl_a'), source: ref(fixtureA.source) })
    );
    scopeA.stop();
    await Promise.resolve();
    expect(hasTableUndoHistory('tbl_a')).toBe(true);

    // 关闭表（最后一个消费者卸载）：微任务后立即清空内存
    scopeA2.stop();
    scopeB.stop();
    await Promise.resolve();
    expect(hasTableUndoHistory('tbl_a')).toBe(false);
    expect(hasTableUndoHistory('tbl_b')).toBe(false);
  });

  it('批量删行撤销走原子 restoreRows，任一行版本冲突时整批不恢复并给出提示', async () => {
    const fixture = createDevGridFixture({ rows: 4, columns: 2, delayMs: 0 });
    const containerId = ref(fixture.containerId);
    const restoreBatchCalls: Array<readonly { readonly rowId: string; readonly expectedVersion: number }[]> = [];
    let singleRestoreCalls = 0;

    const origOps = fixture.source.operations!;
    const wrappedSource = ref({
      ...fixture.source,
      operations: {
        ...origOps,
        async restoreRows(req: Parameters<NonNullable<typeof origOps.restoreRows>>[0]) {
          restoreBatchCalls.push(req.rows);
          return origOps.restoreRows!(req);
        },
        async restoreRow(req: Parameters<NonNullable<typeof origOps.restoreRow>>[0]) {
          singleRestoreCalls += 1;
          return origOps.restoreRow!(req);
        },
      },
    });

    async function readAllRowIds(): Promise<string[]> {
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: fixture.columnIds,
        window: { kind: 'range', start: 0, limit: 20 },
      });
      return page.rows.map(r => r.rowId);
    }

    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId, source: wrappedSource }))!;

    try {
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: fixture.columnIds,
        window: { kind: 'range', start: 0, limit: 4 },
      });
      const [r0, r1, r2] = page.rows;
      const del = await origOps.deleteRows!({
        containerId: fixture.containerId,
        rows: [
          { rowId: r0.rowId, expectedVersion: r0.version },
          { rowId: r1.rowId, expectedVersion: r1.version },
        ],
      });
      expect(del.ok).toBe(true);
      if (!del.ok) throw new Error('deleteRows failed');

      history.recordStep({
        kind: 'deleteRows',
        rows: [
          { rowId: r0.rowId, baseVersion: r0.version, version: del.result[0].version },
          { rowId: r1.rowId, baseVersion: r1.version, version: del.result[1].version },
        ],
      });

      // 成功路径：只调一次 restoreRows，不走逐行 restoreRow
      const undoOk = await history.undo();
      expect(undoOk.appliedCount).toBe(2);
      expect(singleRestoreCalls).toBe(0);
      expect(restoreBatchCalls).toHaveLength(1);
      expect(await readAllRowIds()).toEqual([r0.rowId, r1.rowId, r2.rowId, page.rows[3].rowId]);

      // 重做再删两行，然后外部先把其中一行从回收站恢复制造冲突
      await history.redo();
      expect(await readAllRowIds()).toEqual([r2.rowId, page.rows[3].rowId]);
      const del2 = await origOps.restoreRow!({
        containerId: fixture.containerId,
        rowId: r0.rowId,
        expectedVersion: del.result[0].version + 2,
      });
      expect(del2.ok).toBe(true);

      // 再次撤销批量删除：因 r0 已不在回收站/版本变化，整批不恢复（r1 仍留在回收站），且提示用户
      const undoConflict = await history.undo();
      expect(undoConflict.appliedCount).toBe(0);
      expect(undoConflict.skippedCount).toBe(2);
      expect(undoConflict.notice).toContain('2 条记录均未恢复');
      expect(singleRestoreCalls).toBe(0);
      const idsAfterConflict = await readAllRowIds();
      expect(idsAfterConflict).toContain(r0.rowId);
      expect(idsAfterConflict).not.toContain(r1.rowId);
    } finally {
      scope.stop();
      clearTableUndoHistory(fixture.containerId);
    }
  });

  it('超过 500 条的新增行撤销与重做按 500 行分片执行，并跳过片内外部修改行', async () => {
    const fixture = createDevGridFixture({ rows: 650, columns: 1, delayMs: 0, containerId: 'tbl_chunk' });
    const containerId = ref(fixture.containerId);
    const deleteBatchSizes: number[] = [];
    const restoreBatchSizes: number[] = [];

    const origOps = fixture.source.operations!;
    const wrappedSource = ref({
      ...fixture.source,
      operations: {
        ...origOps,
        async deleteRows(req: Parameters<NonNullable<typeof origOps.deleteRows>>[0]) {
          deleteBatchSizes.push(req.rows.length);
          return origOps.deleteRows!(req);
        },
        async restoreRows(req: Parameters<NonNullable<typeof origOps.restoreRows>>[0]) {
          restoreBatchSizes.push(req.rows.length);
          return origOps.restoreRows!(req);
        },
      },
    });

    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId, source: wrappedSource }))!;

    try {
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: fixture.columnIds,
        window: { kind: 'range', start: 0, limit: 650 },
      });
      expect(page.rows).toHaveLength(650);

      history.recordStep({
        kind: 'addRows',
        rows: page.rows.map(r => ({ rowId: r.rowId, baseVersion: 0, version: r.version })),
      });

      // 修改第二片中的第 520 条记录制造版本冲突。
      const modified = page.rows[520];
      const extWrite = await fixture.source.writeCell({
        containerId: fixture.containerId,
        rowId: modified.rowId,
        columnId: fixture.columnIds[0],
        expectedVersion: modified.version,
        value: '外部改动',
      });
      expect(extWrite.ok).toBe(true);

      const undoRes = await history.undo();
      expect(deleteBatchSizes).toEqual([500, 150]);
      expect(undoRes.appliedCount).toBe(649);
      expect(undoRes.skippedCount).toBe(1);
      expect(undoRes.notice).toBe('有 1 条记录已被修改，未撤销。');
      expect(await fixture.source.count({ containerId: fixture.containerId, sorts: [] })).toBe(1);

      const redoRes = await history.redo();
      expect(restoreBatchSizes).toEqual([500, 150]);
      expect(redoRes.appliedCount).toBe(649);
      expect(redoRes.skippedCount).toBe(1);
      expect(redoRes.notice).toBe('有 1 条记录已被修改，未重做。');
      expect(await fixture.source.count({ containerId: fixture.containerId, sorts: [] })).toBe(650);
    } finally {
      scope.stop();
      clearTableUndoHistory(fixture.containerId);
    }
  });

  it('同一行两次改格之间有系统补值时两步都能撤销，也都能重做', async () => {
    const fixture = createDevGridFixture({ rows: 2, columns: 3, delayMs: 0 });
    const containerId = ref(fixture.containerId);
    const source = ref(fixture.source);

    async function readRow(rowId: string) {
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: fixture.columnIds,
        window: { kind: 'range', start: 0, limit: 1 },
      });
      return page.rows.find(row => row.rowId === rowId) ?? null;
    }

    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId, source }))!;
    try {
      const initial = (await readRow('r0'))!;
      const first = await fixture.source.operations!.writeCells({
        containerId: fixture.containerId,
        cells: [
          { rowId: 'r0', columnId: 'c0', expectedVersion: initial.version, value: '第一次修改' },
        ],
      });
      expect(first.ok).toBe(true);
      if (!first.ok) throw new Error('first edit failed');
      history.recordStep({
        kind: 'cellWrites',
        cells: [
          {
            rowId: 'r0',
            columnId: 'c0',
            beforeValue: initial.cells.c0 ?? null,
            afterValue: '第一次修改',
            baseVersion: initial.version,
            version: first.result[0].version,
          },
        ],
      });

      // 系统列补值改同一行另一列，行版本随之增加，但不进入撤销栈。
      const backfill = await fixture.source.writeCell({
        containerId: fixture.containerId,
        rowId: 'r0',
        columnId: 'c2',
        expectedVersion: first.result[0].version,
        value: '系统补值',
      });
      expect(backfill.ok).toBe(true);
      if (!backfill.ok) throw new Error('backfill failed');

      const beforeSecond = (await readRow('r0'))!;
      const second = await fixture.source.operations!.writeCells({
        containerId: fixture.containerId,
        cells: [
          {
            rowId: 'r0',
            columnId: 'c1',
            expectedVersion: beforeSecond.version,
            value: '第二次修改',
          },
        ],
      });
      expect(second.ok).toBe(true);
      if (!second.ok) throw new Error('second edit failed');
      history.recordStep({
        kind: 'cellWrites',
        cells: [
          {
            rowId: 'r0',
            columnId: 'c1',
            beforeValue: beforeSecond.cells.c1 ?? null,
            afterValue: '第二次修改',
            baseVersion: beforeSecond.version,
            version: second.result[0].version,
          },
        ],
      });

      const undoSecond = await history.undo();
      expect(undoSecond).toMatchObject({ appliedCount: 1, skippedCount: 0 });
      expect((await readRow('r0'))?.cells.c1).toBe(beforeSecond.cells.c1);
      const undoFirst = await history.undo();
      expect(undoFirst).toMatchObject({ appliedCount: 1, skippedCount: 0 });
      expect((await readRow('r0'))?.cells.c0).toBe(initial.cells.c0);
      expect((await readRow('r0'))?.cells.c2).toBe('系统补值');

      const redoFirst = await history.redo();
      expect(redoFirst).toMatchObject({ appliedCount: 1, skippedCount: 0 });
      expect((await readRow('r0'))?.cells.c0).toBe('第一次修改');
      const redoSecond = await history.redo();
      expect(redoSecond).toMatchObject({ appliedCount: 1, skippedCount: 0 });
      expect((await readRow('r0'))?.cells.c1).toBe('第二次修改');
    } finally {
      scope.stop();
      clearTableUndoHistory(fixture.containerId);
    }
  });

  it('新增行后别人填了内容，撤销自己的改格成功，再撤销新增仍被拒绝且行还在', async () => {
    const fixture = createDevGridFixture({ rows: 2, columns: 2, delayMs: 0 });
    const containerId = ref(fixture.containerId);
    const source = ref(fixture.source);

    async function readRow(rowId: string) {
      const idx = await fixture.source.locate({ containerId: fixture.containerId, sorts: [] }, rowId);
      if (idx === null) return null;
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: fixture.columnIds,
        window: { kind: 'range', start: idx, limit: 1 },
      });
      return page.rows[0] ?? null;
    }

    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId, source }))!;
    try {
      const added = await fixture.source.operations!.addRow({
        containerId: fixture.containerId,
        afterRowId: null,
      });
      expect(added.ok).toBe(true);
      if (!added.ok) throw new Error('add failed');
      const rowId = added.result.rowId;
      history.recordStep({
        kind: 'addRows',
        rows: [{ rowId, baseVersion: 0, version: added.result.version }],
      });
      const addedRow = (await readRow(rowId))!;
      const ownEdit = await fixture.source.operations!.writeCells({
        containerId: fixture.containerId,
        cells: [
          {
            rowId,
            columnId: 'c0',
            expectedVersion: addedRow.version,
            value: '我的改格',
          },
        ],
      });
      expect(ownEdit.ok).toBe(true);
      if (!ownEdit.ok) throw new Error('own edit failed');
      history.recordStep({
        kind: 'cellWrites',
        cells: [
          {
            rowId,
            columnId: 'c0',
            beforeValue: addedRow.cells.c0 ?? null,
            afterValue: '我的改格',
            baseVersion: addedRow.version,
            version: ownEdit.result[0].version,
          },
        ],
      });

      const otherEdit = await fixture.source.operations!.writeCells({
        containerId: fixture.containerId,
        cells: [
          {
            rowId,
            columnId: 'c1',
            expectedVersion: ownEdit.result[0].version,
            value: '别人填的内容',
          },
        ],
      });
      expect(otherEdit.ok).toBe(true);

      const undoEdit = await history.undo();
      expect(undoEdit).toMatchObject({ appliedCount: 1, skippedCount: 0 });
      expect((await readRow(rowId))?.cells.c0).toBe(addedRow.cells.c0);
      expect((await readRow(rowId))?.cells.c1).toBe('别人填的内容');

      const undoAdd = await history.undo();
      expect(undoAdd).toMatchObject({ appliedCount: 0, skippedCount: 1 });
      expect(undoAdd.notice).toBe('有 1 条记录已被修改，未撤销。');
      expect(await readRow(rowId)).not.toBeNull();
    } finally {
      scope.stop();
      clearTableUndoHistory(fixture.containerId);
    }
  });

  it('编辑新记录期间脚本填了别的列：撤销只还原自己的改格，再撤销新增不会连脚本写的内容一起删掉', async () => {
    const fixture = createDevGridFixture({ rows: 2, columns: 2, delayMs: 0 });
    const containerId = ref(fixture.containerId);
    const source = ref(fixture.source);
    const query = { containerId: fixture.containerId, sorts: [] };

    async function readRow(rowId: string) {
      const start = await fixture.source.locate(query, rowId);
      if (start === null) return null;
      const page = await fixture.source.readWindow({
        ...query,
        columnIds: fixture.columnIds,
        window: { kind: 'range', start, limit: 1 },
      });
      return page.rows[0] ?? null;
    }

    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId, source }))!;
    try {
      const added = await fixture.source.operations!.addRow({
        containerId: fixture.containerId,
        afterRowId: null,
      });
      if (!added.ok) throw new Error('add failed');
      const rowId = added.result.rowId;
      history.recordStep({
        kind: 'addRows',
        rows: [{ rowId, baseVersion: 0, version: added.result.version }],
      });
      const shown = (await readRow(rowId))!;
      const controller = scope.run(() =>
        useGridEditController({
          source,
          tableRows: ref(readRowsByQuery(fixture.source)),
          containerId,
          registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
          getRow: () => shown,
          applyConfirmedWrite: () => {},
          onCellWriteCommitted: edit => history.recordStep({ kind: 'cellWrites', cells: [edit] }),
        })
      )!;
      controller.startEdit({
        rowIndex: 0,
        column: { id: 'c0', label: '标题', type: 'text', width: 160 },
      });
      controller.setDraft('我的改格');
      const byScript = await fixture.source.writeCell({
        containerId: fixture.containerId,
        rowId,
        columnId: 'c1',
        expectedVersion: shown.version,
        value: 7,
      });
      expect(byScript.ok).toBe(true);
      expect(await controller.commitEdit()).toBe(true);
      expect((await readRow(rowId))?.cells).toEqual({ c0: '我的改格', c1: 7 });

      expect(await history.undo()).toMatchObject({ appliedCount: 1, skippedCount: 0 });
      expect((await readRow(rowId))?.cells).toEqual({ c0: shown.cells.c0, c1: 7 });

      const undoAdd = await history.undo();
      expect(undoAdd).toMatchObject({ appliedCount: 0, skippedCount: 1 });
      expect(undoAdd.notice).toBe('有 1 条记录已被修改，未撤销。');
      expect((await readRow(rowId))?.cells.c1).toBe(7);
    } finally {
      scope.stop();
      clearTableUndoHistory(fixture.containerId);
    }
  });

  it('看板拖动后系统给这一行补值，撤销和重做仍按列值成功', async () => {
    const fixture = createDevGridFixture({ rows: 3, columns: 2, delayMs: 0 });
    const containerId = ref(fixture.containerId);
    const source = ref(fixture.source);

    async function readRow(rowId: string) {
      const idx = await fixture.source.locate({ containerId: fixture.containerId, sorts: [] }, rowId);
      if (idx === null) return null;
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: fixture.columnIds,
        window: { kind: 'range', start: idx, limit: 1 },
      });
      return page.rows[0] ?? null;
    }

    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId, source }))!;
    try {
      const initial = (await readRow('r0'))!;
      const drag = await fixture.source.operations!.moveBoardCard!({
        containerId: fixture.containerId,
        rowId: 'r0',
        columnId: 'c0',
        expectedVersion: initial.version,
        value: '拖到新列',
        afterRowId: 'r2',
      });
      expect(drag.ok).toBe(true);
      if (!drag.ok) throw new Error('drag failed');
      history.recordStep({
        kind: 'moveBoardCard',
        rowId: 'r0',
        columnId: 'c0',
        beforeValue: initial.cells.c0 ?? null,
        afterValue: '拖到新列',
        previousAfterRowId: null,
        nextAfterRowId: 'r2',
        baseVersion: initial.version,
        version: drag.result.version,
      });

      const backfill = await fixture.source.writeCell({
        containerId: fixture.containerId,
        rowId: 'r0',
        columnId: 'c1',
        expectedVersion: drag.result.version,
        value: '系统补值',
      });
      expect(backfill.ok).toBe(true);

      const undo = await history.undo();
      expect(undo).toMatchObject({ appliedCount: 1, skippedCount: 0 });
      expect((await readRow('r0'))?.cells.c0).toBe(initial.cells.c0);
      const redo = await history.redo();
      expect(redo).toMatchObject({ appliedCount: 1, skippedCount: 0 });
      expect((await readRow('r0'))?.cells.c0).toBe('拖到新列');
    } finally {
      scope.stop();
      clearTableUndoHistory(fixture.containerId);
    }
  });

  it('整批任务状态撤销遇冲突时整批计入跳过并离开撤销栈，下一次撤销处理更早的步骤', async () => {
    const fixture = createDevGridFixture({ rows: 4, columns: 2, delayMs: 0 });
    const containerId = ref(fixture.containerId);
    const source = ref({ ...fixture.source, taskStatusId: 'c0' });

    async function readRow(rowId: string) {
      const idx = await fixture.source.locate({ containerId: fixture.containerId, sorts: [] }, rowId);
      if (idx === null) return null;
      const page = await fixture.source.readWindow({
        containerId: fixture.containerId,
        sorts: [],
        columnIds: fixture.columnIds,
        window: { kind: 'range', start: idx, limit: 1 },
      });
      return page.rows[0] ?? null;
    }

    const scope = effectScope();
    const history = scope.run(() => useTableUndoHistory({ containerId, source }))!;
    try {
      const r2 = (await readRow('r2'))!;
      const earlier = await fixture.source.operations!.writeCells({
        containerId: fixture.containerId,
        cells: [
          { rowId: 'r2', columnId: 'c1', expectedVersion: r2.version, value: '更早的修改' },
        ],
      });
      expect(earlier.ok).toBe(true);
      if (!earlier.ok) throw new Error('earlier edit failed');
      history.recordStep({
        kind: 'cellWrites',
        cells: [
          {
            rowId: 'r2',
            columnId: 'c1',
            beforeValue: r2.cells.c1 ?? null,
            afterValue: '更早的修改',
            baseVersion: r2.version,
            version: earlier.result[0].version,
          },
        ],
      });

      const rows = await Promise.all(['r0', 'r1', 'r2'].map(readRow));
      const afterValues = ['完成 0', '完成 1', '完成 2'];
      const batch = await fixture.source.operations!.writeCells({
        containerId: fixture.containerId,
        cells: rows.map((row, index) => ({
          rowId: row!.rowId,
          columnId: 'c0',
          expectedVersion: row!.version,
          value: afterValues[index],
        })),
      });
      expect(batch.ok).toBe(true);
      if (!batch.ok) throw new Error('status batch failed');
      history.recordStep({
        kind: 'cellWrites',
        cells: batch.result.map((item, index) => ({
          rowId: item.rowId,
          columnId: 'c0',
          beforeValue: rows[index]!.cells.c0 ?? null,
          afterValue: afterValues[index],
          baseVersion: rows[index]!.version,
          version: item.version,
        })),
      });

      const changedRow = (await readRow('r1'))!;
      const otherEdit = await fixture.source.operations!.writeCells({
        containerId: fixture.containerId,
        cells: [
          {
            rowId: 'r1',
            columnId: 'c0',
            expectedVersion: changedRow.version,
            value: '别人改的状态',
          },
        ],
      });
      expect(otherEdit.ok).toBe(true);

      const undoBatch = await history.undo();
      expect(undoBatch).toMatchObject({ appliedCount: 0, skippedCount: 3 });
      expect(undoBatch.notice).toBe('有 3 个单元格已被修改，未撤销');
      expect((await readRow('r0'))?.cells.c0).toBe(afterValues[0]);
      expect((await readRow('r1'))?.cells.c0).toBe('别人改的状态');
      expect((await readRow('r2'))?.cells.c0).toBe(afterValues[2]);

      const undoEarlier = await history.undo();
      expect(undoEarlier).toMatchObject({ appliedCount: 1, skippedCount: 0 });
      expect((await readRow('r2'))?.cells.c1).toBe(r2.cells.c1);
    } finally {
      scope.stop();
      clearTableUndoHistory(fixture.containerId);
    }
  });
});
