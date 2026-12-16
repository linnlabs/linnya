import assert from 'node:assert/strict';
import { effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import {
  CSV_UNDO_MAX_ROWS,
  type BaseRowBatchReceipt,
  type BaseRowEditReceipt,
  type BaseRowWindowSource,
} from '../base/src/shared';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { importCsv, previewCsv } from '../base/src/backend/features/csv/importView';
import { editGridRows } from '../base/src/backend/features/gridOperations/rowEdits';
import { pasteCells } from '../base/src/backend/features/gridOperations/paste';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { csvUndoStepFromReceipt } from '../base/src/renderer/features/csv/csvPresentation';
import {
  clearTableUndoHistory,
  recordTableUndoStep,
  replaceTopTableUndoStep,
  useTableUndoHistory,
} from '../base/src/renderer/features/grid';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { baseWorkspace } from './fixtures/baseProject';
import { taskTable } from './fixtures/baseTaskTable';

type Runtime = ReturnType<ReturnType<typeof createBaseRows>>;

function asSingleReceipt(res: BaseRowEditReceipt | BaseRowBatchReceipt): BaseRowEditReceipt {
  if (!res.ok) return res;
  if (!('rowId' in res.result)) throw new Error('expected single row edit receipt');
  return { ok: true, result: res.result };
}

function asBatchReceipt(res: BaseRowEditReceipt | BaseRowBatchReceipt): BaseRowBatchReceipt {
  if (!res.ok) return res;
  if ('rowId' in res.result) throw new Error('expected batch row edit receipt');
  return { ok: true, result: res.result };
}

function sqliteRowSource(
  db: PluginSqliteDatabasePort,
  runtime: Runtime,
  taskStatusId?: string
): BaseRowWindowSource {
  return {
    ...runtime.source,
    taskStatusId,
    operations: {
      addRow: async req => asSingleReceipt(editGridRows(db, runtime, { op: 'addRow', request: req })),
      moveRow: async req => asSingleReceipt(editGridRows(db, runtime, { op: 'moveRow', request: req })),
      saveViewColumns: async req => ({ ok: true, result: { viewId: req.viewId ?? '', revision: 0 } }),
      writeCells: async req => pasteCells(db, runtime, req.containerId, req.cells),
      deleteRow: async req =>
        asSingleReceipt(editGridRows(db, runtime, { op: 'deleteRow', request: req })),
      deleteRows: async req =>
        asBatchReceipt(
          editGridRows(db, runtime, {
            op: 'deleteRows',
            request: { containerId: req.containerId, rows: [...req.rows] },
          })
        ),
      restoreRow: async req =>
        asSingleReceipt(editGridRows(db, runtime, { op: 'restoreRow', request: req })),
      restoreRows: async req =>
        asBatchReceipt(
          editGridRows(db, runtime, {
            op: 'restoreRows',
            request: { containerId: req.containerId, rows: [...req.rows] },
          })
        ),
    },
  };
}

async function createCsvTable() {
  const ws = await baseWorkspace();
  const runtime = createBaseRows()(ws.db, ws.projectId);
  const addCol = (
    name: string,
    type: 'text' | 'number' | 'date',
    options?: { unique?: boolean }
  ) => {
    const created = changeColumn(ws.db, ws.projectId, {
      kind: 'create',
      containerId: ws.tableId,
      viewId: null,
      name,
      type,
      expectedLayoutRevision: runtime.layoutFor(ws.tableId).revision,
    });
    assert(created.ok, JSON.stringify(created));
    if (options?.unique) {
      const setU = changeColumn(ws.db, ws.projectId, {
        kind: 'unique',
        containerId: ws.tableId,
        columnId: created.result.columnId,
        unique: true,
        expectedLayoutRevision: runtime.layoutFor(ws.tableId).revision,
      });
      assert(setU.ok, JSON.stringify(setU));
      expect(
        runtime.layoutFor(ws.tableId).columns.find(c => c.columnId === created.result.columnId)?.unique
      ).toBe(true);
    }
    return created.result.columnId;
  };
  return { ...ws, runtime, addCol };
}

describe('CSV 导入撤销与重做（SQLite 全链路）', () => {
  it('按列更新加新增合并为一步撤销与重做，保留导入新建列，跳过行与未变行不受影响', async ({
    onTestFinished,
  }) => {
    const ws = await createCsvTable();
    onTestFinished(() => {
      clearTableUndoHistory(ws.tableId);
      ws.close();
    });
    const { db, projectId, tableId, runtime, addCol } = ws;
    const codeCol = addCol('编号', 'text', { unique: true });
    const titleCol = addCol('标题', 'text');
    const amountCol = addCol('金额', 'number');

    const seed = await importCsv(db, projectId, runtime, {
      containerId: tableId,
      text: '编号,标题,金额\nA-1,旧标题一,100\nA-2,旧标题二,200\nA-3,不变三,300',
      key: 'seed',
      expectedRevision: runtime.layoutFor(tableId).revision,
      createColumns: [],
    });
    assert(seed.ok);
    assert(seed.undo);
    const [r1, r2, r3] = seed.undo.createdRows.map(r => r.rowId);

    const scope = effectScope();
    onTestFinished(() => scope.stop());
    const source = ref(sqliteRowSource(db, runtime));
    const history = scope.run(() =>
      useTableUndoHistory({ containerId: ref(tableId), source })
    )!;

    // 匹配更新 A-1、A-2，A-3 值不变，新增 A-4、A-5，跳过坏行 A-BAD，同时新建“备注”列。
    const updateCsv = [
      '编号,标题,金额,备注',
      'A-1,新标题一,150,备注一',
      'A-2,新标题二,250,备注二',
      'A-3,不变三,300,',
      'A-4,新增四,400,备注四',
      'A-5,新增五,500,备注五',
      'A-BAD,坏金额行,非数字,跳过备注',
    ].join('\n');
    const pre = previewCsv(db, projectId, runtime, tableId, updateCsv, {
      match: codeCol,
      createTypes: { 备注: 'text' },
    });
    expect(pre).toMatchObject({ createdCount: 2, updatedCount: 3, conflictCount: 1 });

    const imported = await importCsv(db, projectId, runtime, {
      containerId: tableId,
      text: updateCsv,
      match: codeCol,
      createTypes: { 备注: 'text' },
      skipInvalidRows: true,
      key: 'upsert-1',
      expectedRevision: pre.revision,
      createColumns: [],
    });
    assert(imported.ok);
    assert(imported.undo);
    const noteCol = runtime.layoutFor(tableId).columns.find(c => c.label === '备注')?.columnId;
    assert(noteCol, '应已创建备注列');

    expect(imported.undo.createdRows).toHaveLength(2);
    const [r4, r5] = imported.undo.createdRows.map(r => r.rowId);
    // A-3 没变化，不应进入撤销单元格清单。
    expect(imported.undo.updatedCells.some(c => c.rowId === r3)).toBe(false);

    const step = csvUndoStepFromReceipt(imported.undo);
    assert(step);
    recordTableUndoStep(tableId, step);
    expect(history.toolbarState.value.canUndo).toBe(true);
    expect(runtime.access.records.count({ containerId: tableId }).total).toBe(5);

    // 撤销：A-1/A-2 恢复旧值且新建列清空为 null，A-4/A-5 进回收站，新建列保留，A-3 保持不变。
    const undoRes = await history.undo();
    expect(undoRes.performed).toBe(true);
    expect(undoRes.skippedCount).toBe(0);
    expect(undoRes.notice).toBeNull();
    expect(runtime.access.records.count({ containerId: tableId }).total).toBe(3);
    expect(runtime.access.records.read(r1)?.values).toMatchObject({
      [titleCol]: '旧标题一',
      [amountCol]: 100,
    });
    expect(runtime.access.records.read(r1)?.values[noteCol] ?? null).toBeNull();
    expect(runtime.access.records.read(r2)?.values).toMatchObject({
      [titleCol]: '旧标题二',
      [amountCol]: 200,
    });
    expect(runtime.access.records.read(r2)?.values[noteCol] ?? null).toBeNull();
    expect(runtime.access.records.read(r3)?.values).toMatchObject({
      [titleCol]: '不变三',
      [amountCol]: 300,
    });
    expect(runtime.access.records.read(r4)?.inTrash).toBe(true);
    expect(runtime.access.records.read(r5)?.inTrash).toBe(true);
    expect(runtime.layoutFor(tableId).columns.some(c => c.columnId === noteCol)).toBe(true);

    // 重做：A-4/A-5 从回收站恢复，A-1/A-2 重新写回导入后的值（含新建列）。
    const redoRes = await history.redo();
    expect(redoRes.performed).toBe(true);
    expect(redoRes.skippedCount).toBe(0);
    expect(runtime.access.records.count({ containerId: tableId }).total).toBe(5);
    expect(runtime.access.records.read(r1)?.values).toMatchObject({
      [titleCol]: '新标题一',
      [amountCol]: 150,
      [noteCol]: '备注一',
    });
    expect(runtime.access.records.read(r2)?.values).toMatchObject({
      [titleCol]: '新标题二',
      [amountCol]: 250,
      [noteCol]: '备注二',
    });
    expect(runtime.access.records.read(r4)?.inTrash).toBe(false);
    expect(runtime.access.records.read(r5)?.inTrash).toBe(false);
    expect(runtime.access.records.read(r4)?.values[noteCol]).toBe('备注四');
  });

  it('撤销前部分记录被外部修改时，跳过冲突行并提示条数，不覆盖外部改动，后续重做同样跳过', async ({
    onTestFinished,
  }) => {
    const ws = await createCsvTable();
    onTestFinished(() => {
      clearTableUndoHistory(ws.tableId);
      ws.close();
    });
    const { db, projectId, tableId, runtime, addCol } = ws;
    const codeCol = addCol('编号', 'text', { unique: true });
    const titleCol = addCol('标题', 'text');
    const amountCol = addCol('金额', 'number');

    const seed = await importCsv(db, projectId, runtime, {
      containerId: tableId,
      text: '编号,标题,金额\nK-1,原一,10\nK-2,原二,20',
      key: 'seed',
      expectedRevision: runtime.layoutFor(tableId).revision,
      createColumns: [],
    });
    assert(seed.ok && seed.undo);
    const [e1, e2] = seed.undo.createdRows.map(r => r.rowId);

    const scope = effectScope();
    onTestFinished(() => scope.stop());
    const history = scope.run(() =>
      useTableUndoHistory({
        containerId: ref(tableId),
        source: ref(sqliteRowSource(db, runtime)),
      })
    )!;

    const imported = await importCsv(db, projectId, runtime, {
      containerId: tableId,
      text: '编号,标题,金额\nK-1,改一,11\nK-2,改二,22\nK-3,新三,33\nK-4,新四,44',
      match: codeCol,
      key: 'import-conflict',
      expectedRevision: runtime.layoutFor(tableId).revision,
      createColumns: [],
    });
    assert(imported.ok && imported.undo);
    const [c1, c2] = imported.undo.createdRows.map(r => r.rowId);
    const step = csvUndoStepFromReceipt(imported.undo);
    assert(step);
    recordTableUndoStep(tableId, step);

    // 模拟别处修改了更新行 e2 和新增行 c2。
    const e2Row = runtime.access.records.read(e2)!;
    const c2Row = runtime.access.records.read(c2)!;
    const ext = runtime.access.records.writeBatch([
      {
        kind: 'set',
        id: e2,
        expectedRevision: e2Row.revision,
        cells: { [titleCol]: { value: '别处改过的二' } },
      },
      {
        kind: 'set',
        id: c2,
        expectedRevision: c2Row.revision,
        cells: { [titleCol]: { value: '别处改过的四' } },
      },
    ]);
    assert(ext.kind === 'written');

    const undoRes = await history.undo();
    expect(undoRes.performed).toBe(true);
    expect(undoRes.skippedCount).toBe(2);
    expect(undoRes.notice).toBe('有 2 条记录已被修改，未撤销。');
    expect(runtime.access.records.read(e1)?.values).toMatchObject({
      [titleCol]: '原一',
      [amountCol]: 10,
    });
    expect(runtime.access.records.read(e2)?.values[titleCol]).toBe('别处改过的二');
    expect(runtime.access.records.read(c1)?.inTrash).toBe(true);
    expect(runtime.access.records.read(c2)?.inTrash).toBe(false);
    expect(runtime.access.records.read(c2)?.values[titleCol]).toBe('别处改过的四');

    // 重做：恢复 c1 与 e1，跳过外部改动过的 e2 与 c2。
    const redoRes = await history.redo();
    expect(redoRes.performed).toBe(true);
    expect(redoRes.skippedCount).toBe(2);
    expect(redoRes.notice).toBe('有 2 条记录已被修改，未重做。');
    expect(runtime.access.records.read(e1)?.values).toMatchObject({
      [titleCol]: '改一',
      [amountCol]: 11,
    });
    expect(runtime.access.records.read(e2)?.values[titleCol]).toBe('别处改过的二');
    expect(runtime.access.records.read(c1)?.inTrash).toBe(false);
    expect(runtime.access.records.read(c2)?.values[titleCol]).toBe('别处改过的四');
  });

  it('中途停止导入后已提交的分段可以撤销，同键续传完成后可合并为一步撤销', async ({
    onTestFinished,
  }) => {
    const ws = await createCsvTable();
    onTestFinished(() => {
      clearTableUndoHistory(ws.tableId);
      ws.close();
    });
    const { db, projectId, tableId, runtime, addCol } = ws;
    addCol('标题', 'text');

    const rows = Array.from({ length: 120 }, (_, i) => `条目-${i + 1}`);
    const csvText = ['标题', ...rows].join('\n');

    const scope = effectScope();
    onTestFinished(() => scope.stop());
    const history = scope.run(() =>
      useTableUndoHistory({
        containerId: ref(tableId),
        source: ref(sqliteRowSource(db, runtime)),
      })
    )!;

    // 1. 中途停止：只提交了首批 50 行，撤销后归零，重做回到 50 行。
    const controller1 = new AbortController();
    const stopped = await importCsv(
      db,
      projectId,
      runtime,
      {
        containerId: tableId,
        text: csvText,
        key: 'stop-only',
        expectedRevision: runtime.layoutFor(tableId).revision,
        createColumns: [],
      },
      controller1.signal,
      undefined,
      () => controller1.abort()
    );
    expect(stopped.ok).toBe(false);
    expect(stopped.committed).toBe(50);
    assert(stopped.undo);
    expect(stopped.undo.createdRows).toHaveLength(50);

    const stopStep = csvUndoStepFromReceipt(stopped.undo);
    assert(stopStep);
    recordTableUndoStep(tableId, stopStep);
    expect(runtime.access.records.count({ containerId: tableId }).total).toBe(50);

    const undoStop = await history.undo();
    expect(undoStop.performed).toBe(true);
    expect(runtime.access.records.count({ containerId: tableId }).total).toBe(0);

    const redoStop = await history.redo();
    expect(redoStop.performed).toBe(true);
    expect(runtime.access.records.count({ containerId: tableId }).total).toBe(50);

    // 2. 停止后再用同一幂等键续传完成，合并为栈顶一步，一次撤销移入回收站全部 120 条。
    const controller2 = new AbortController();
    const resumeReq = {
      containerId: tableId,
      text: csvText,
      key: 'stop-then-resume',
      expectedRevision: runtime.layoutFor(tableId).revision,
      createColumns: [],
    };
    const firstPart = await importCsv(
      db,
      projectId,
      runtime,
      resumeReq,
      controller2.signal,
      undefined,
      () => controller2.abort()
    );
    expect(firstPart.ok).toBe(false);
    expect(firstPart.committed).toBe(50);
    assert(firstPart.undo);
    const firstStep = csvUndoStepFromReceipt(firstPart.undo);
    assert(firstStep && firstStep.kind === 'addRows');
    recordTableUndoStep(tableId, firstStep);

    const restPart = await importCsv(db, projectId, runtime, resumeReq);
    assert(restPart.ok && restPart.undo);
    expect(restPart.committed).toBe(120);
    expect(restPart.undo.createdRows).toHaveLength(70);
    const restStep = csvUndoStepFromReceipt(restPart.undo);
    assert(restStep && restStep.kind === 'addRows');
    const merged = replaceTopTableUndoStep(tableId, firstStep, {
      kind: 'addRows',
      rows: [...firstStep.rows, ...restStep.rows],
    });
    expect(merged).toBe(true);
    expect(runtime.access.records.count({ containerId: tableId }).total).toBe(170);

    await history.undo();
    expect(runtime.access.records.count({ containerId: tableId }).total).toBe(50);
    await history.redo();
    expect(runtime.access.records.count({ containerId: tableId }).total).toBe(170);
  });

  it('唯一列约束：撤销或重做与表内已有值冲突时拒绝并回滚，不留半截状态，解除冲突后可重试成功', async ({
    onTestFinished,
  }) => {
    const ws = await createCsvTable();
    onTestFinished(() => {
      clearTableUndoHistory(ws.tableId);
      ws.close();
    });
    const { db, projectId, tableId, runtime, addCol } = ws;
    const keyCol = addCol('名称', 'text');
    const skuCol = addCol('唯一码', 'text', { unique: true });

    const seed = await importCsv(db, projectId, runtime, {
      containerId: tableId,
      text: '名称,唯一码\n甲,U-1',
      key: 'seed-unique',
      expectedRevision: runtime.layoutFor(tableId).revision,
      createColumns: [],
    });
    assert(seed.ok && seed.undo);
    const r1 = seed.undo.createdRows[0].rowId;

    const scope = effectScope();
    onTestFinished(() => scope.stop());
    const history = scope.run(() =>
      useTableUndoHistory({
        containerId: ref(tableId),
        source: ref(sqliteRowSource(db, runtime)),
      })
    )!;

    // 匹配“名称”把甲的唯一码从 U-1 改为 U-2，同时新增乙（U-3）。
    const imported = await importCsv(db, projectId, runtime, {
      containerId: tableId,
      text: '名称,唯一码\n甲,U-2\n乙,U-3',
      match: keyCol,
      key: 'upsert-unique',
      expectedRevision: runtime.layoutFor(tableId).revision,
      createColumns: [],
    });
    assert(imported.ok && imported.undo);
    const r2 = imported.undo.createdRows[0].rowId;
    const step = csvUndoStepFromReceipt(imported.undo);
    assert(step);
    recordTableUndoStep(tableId, step);

    // 另建记录丙占用旧唯一码 U-1，阻止撤销写回甲的旧值。
    const blocker1 = asSingleReceipt(
      editGridRows(db, runtime, {
        op: 'addRow',
        request: { containerId: tableId, afterRowId: null, cells: { [keyCol]: '丙', [skuCol]: 'U-1' } },
      })
    );
    assert(blocker1.ok);
    const r3 = blocker1.result.rowId;

    const blockedUndo = await history.undo();
    expect(blockedUndo.appliedCount).toBe(0);
    expect(blockedUndo.notice).toContain('不允许重复');
    // 第一阶段已删的乙必须已回滚恢复，且该步仍留在撤销栈顶。
    expect(runtime.access.records.read(r1)?.values[skuCol]).toBe('U-2');
    expect(runtime.access.records.read(r2)?.inTrash).toBe(false);
    expect(history.toolbarState.value.canUndo).toBe(true);
    expect(history.toolbarState.value.canRedo).toBe(false);

    // 移除丙释放 U-1 后，再次撤销应完整成功。
    const delBlocker1 = editGridRows(db, runtime, {
      op: 'deleteRow',
      request: { containerId: tableId, rowId: r3, expectedVersion: blocker1.result.version },
    });
    assert(delBlocker1.ok);

    const okUndo = await history.undo();
    expect(okUndo.performed).toBe(true);
    expect(okUndo.notice).toBeNull();
    expect(runtime.access.records.read(r1)?.values[skuCol]).toBe('U-1');
    expect(runtime.access.records.read(r2)?.inTrash).toBe(true);

    // 另建记录丁占用乙的唯一码 U-3，阻止重做恢复乙，并回滚甲的新值。
    const blocker2 = asSingleReceipt(
      editGridRows(db, runtime, {
        op: 'addRow',
        request: { containerId: tableId, afterRowId: null, cells: { [keyCol]: '丁', [skuCol]: 'U-3' } },
      })
    );
    assert(blocker2.ok);
    const r4 = blocker2.result.rowId;

    const blockedRedo = await history.redo();
    expect(blockedRedo.appliedCount).toBe(0);
    expect(blockedRedo.notice).toContain('不允许重复');
    expect(runtime.access.records.read(r1)?.values[skuCol]).toBe('U-1');
    expect(runtime.access.records.read(r2)?.inTrash).toBe(true);
    expect(history.toolbarState.value.canRedo).toBe(true);

    // 移除丁释放 U-3 后重做成功。
    const delBlocker2 = editGridRows(db, runtime, {
      op: 'deleteRow',
      request: { containerId: tableId, rowId: r4, expectedVersion: blocker2.result.version },
    });
    assert(delBlocker2.ok);
    const okRedo = await history.redo();
    expect(okRedo.performed).toBe(true);
    expect(runtime.access.records.read(r1)?.values[skuCol]).toBe('U-2');
    expect(runtime.access.records.read(r2)?.inTrash).toBe(false);
  });

  it('任务表约束：领取中任务非状态更新与禁止 Agent 编辑列可撤销，导入后被领取的行跳过不回收，验收与领取保护不绕过', async ({
    onTestFinished,
  }) => {
    const p = await taskTable();
    onTestFinished(() => {
      clearTableUndoHistory(p.table);
      p.close();
    });
    const { db, projectId, table, roles } = p;
    p.acceptance();
    const runtime = p.rowsFor(db, projectId, true);

    // 创建禁止 Agent 编辑的列与备注列。
    const lockedRes = changeColumn(db, projectId, {
      kind: 'create',
      containerId: table,
      viewId: null,
      name: '人工核定',
      type: 'text',
      expectedLayoutRevision: p.layout().revision,
    });
    assert(lockedRes.ok);
    const lockedCol = lockedRes.result.columnId;
    const setAccess = changeColumn(db, projectId, {
      kind: 'agentAccess',
      containerId: table,
      columnId: lockedCol,
      agentEditable: false,
      expectedLayoutRevision: p.layout().revision,
    });
    assert(setAccess.ok);
    expect(p.layout().columns.find(c => c.columnId === lockedCol)?.agentEditable).toBe(false);

    // T1 处于领取中；T2 待办（用于测试用户带验收列直接改状态并撤销）。
    const t1 = p.seed({ [roles.instructions]: '稿件甲', [roles.status]: p.todo, [lockedCol]: '初版' });
    const t2 = p.seed({ [roles.instructions]: '稿件乙', [roles.status]: p.todo });
    const claimed = await p.cli(['task', 'claim', table, t1, '1', '开始执行'], 'editor', false, 'main');
    expect(claimed).toMatchObject({ ok: true });
    expect(p.records.read(t1)?.claimedByConversationId).toBeTruthy();

    const scope = effectScope();
    onTestFinished(() => scope.stop());
    const history = scope.run(() =>
      useTableUndoHistory({
        containerId: ref(table),
        source: ref(sqliteRowSource(db, runtime, roles.status)),
      })
    )!;

    // 1. 用户通过 CSV 匹配更新领取中任务 T1 的“人工核定”列（agentEditable=false），
    //    同时验证用户操作不受 agentEditable=false 限制，且撤销/重做不破坏领取。
    const doneLabel = p.layout().columns
      .find(c => c.columnId === roles.status)!
      .options!.find(o => o.id === p.done)!.name;
    const todoLabel = p.layout().columns
      .find(c => c.columnId === roles.status)!
      .options!.find(o => o.id === p.todo)!.name;
    const csvText = [
      '提纲,交付环节,人工核定',
      `稿件甲,,复核通过`,
      `稿件乙,${doneLabel},已核定`,
      `稿件丙,${todoLabel},待审`,
      `稿件丁,${todoLabel},待审`,
    ].join('\n');
    const nonStatusImport = await importCsv(db, projectId, runtime, {
      containerId: table,
      text: '提纲,人工核定\n稿件甲,复核通过',
      match: roles.instructions,
      key: 'task-non-status',
      expectedRevision: p.layout().revision,
      createColumns: [],
    });
    assert(nonStatusImport.ok && nonStatusImport.undo);
    const stepLocked = csvUndoStepFromReceipt(nonStatusImport.undo);
    assert(stepLocked);
    recordTableUndoStep(table, stepLocked);
    expect(p.records.read(t1)?.values[lockedCol]).toBe('复核通过');
    expect(p.records.read(t1)?.claimedByConversationId).toBeTruthy();

    const undoLocked = await history.undo();
    expect(undoLocked.performed).toBe(true);
    expect(undoLocked.skippedCount).toBe(0);
    expect(p.records.read(t1)?.values[lockedCol]).toBe('初版');
    expect(p.records.read(t1)?.claimedByConversationId).toBeTruthy();

    const redoLocked = await history.redo();
    expect(redoLocked.performed).toBe(true);
    expect(p.records.read(t1)?.values[lockedCol]).toBe('复核通过');
    expect(p.records.read(t1)?.claimedByConversationId).toBeTruthy();

    // 2. 用户导入两条新的待办任务 T3/T4，Agent 随后领取 T4；撤销时 T3 进回收站，已被领取的 T4 跳过不回收。
    const newTasksImport = await importCsv(db, projectId, runtime, {
      containerId: table,
      text: `提纲,交付环节,人工核定\n稿件丙,${todoLabel},待审\n稿件丁,${todoLabel},待审`,
      key: 'task-new-pair',
      expectedRevision: p.layout().revision,
      createColumns: [],
    });
    assert(newTasksImport.ok && newTasksImport.undo);
    const [t3, t4] = newTasksImport.undo.createdRows.map(r => r.rowId);
    const step1 = csvUndoStepFromReceipt(newTasksImport.undo);
    assert(step1);
    recordTableUndoStep(table, step1);

    const t4Rev = p.records.read(t4)!.revision;
    const claimT4 = await p.cli(
      ['task', 'claim', table, t4, String(t4Rev), '认领新导入任务'],
      'editor',
      false,
      'main'
    );
    expect(claimT4).toMatchObject({ ok: true });

    const undo1 = await history.undo();
    expect(undo1.performed).toBe(true);
    expect(undo1.skippedCount).toBe(1);
    expect(undo1.notice).toBe('有 1 条记录已被修改，未撤销。');
    expect(p.records.read(t3)?.inTrash).toBe(true);
    expect(p.records.read(t4)?.inTrash).toBe(false);
    expect(p.records.read(t4)?.claimedByConversationId).toBeTruthy();

    // 重做：T3 恢复活动，T4 仍保持领取中不被改动。
    const redo1 = await history.redo();
    expect(redo1.performed).toBe(true);
    expect(redo1.skippedCount).toBe(1);
    expect(p.records.read(t3)?.inTrash).toBe(false);
    expect(p.records.read(t4)?.claimedByConversationId).toBeTruthy();

    // 2. 用户导入把未领取任务 T2 状态改为已完成（有验收列时人可改），可正常撤销回待办；
    // 而领取中的 T1 改状态离开进行中在无确认时返回 user_interface_required，不会被绕过。
    const statusImport = await importCsv(db, projectId, runtime, {
      containerId: table,
      text: `提纲,交付环节\n稿件乙,${doneLabel}`,
      match: roles.instructions,
      key: 'task-status-t2',
      expectedRevision: p.layout().revision,
      createColumns: [],
    });
    assert(statusImport.ok && statusImport.undo);
    expect(p.records.read(t2)?.values[roles.status]).toBe(p.done);
    const step2 = csvUndoStepFromReceipt(statusImport.undo);
    assert(step2);
    recordTableUndoStep(table, step2);
    const undo2 = await history.undo();
    expect(undo2.performed).toBe(true);
    expect(p.records.read(t2)?.values[roles.status]).toBe(p.todo);

    // 验证撤销状态写回若命中领取中任务且无确认授权，不会绕过领取保护。
    const t1Now = p.records.read(t1)!;
    const directUndoCheck = pasteCells(db, runtime, table, [
      { rowId: t1, columnId: roles.status, expectedVersion: t1Now.revision, value: p.todo },
    ]);
    expect(directUndoCheck.ok).toBe(false);
    if (!directUndoCheck.ok) {
      expect(directUndoCheck.code).toBe('user_interface_required');
    }
    expect(p.records.read(t1)?.claimedByConversationId).toBeTruthy();

    // 验证验收列规则：Agent CLI 导入写入“定稿”被 approval_required 拦截，且普通 CLI 导入也不返回 undo。
    const cliDoneBlocked = await importCsv(
      db,
      projectId,
      runtime,
      {
        containerId: table,
        text: `提纲,交付环节\nCLI 越权完成,${doneLabel}`,
        key: 'cli-approval-blocked',
        expectedRevision: p.layout().revision,
        createColumns: [],
      },
      undefined,
      { db, project: projectId, conversationId: 'conv-cli' }
    );
    expect(cliDoneBlocked).toMatchObject({ ok: false, code: 'approval_required' });
    const cliImport = await importCsv(
      db,
      projectId,
      runtime,
      {
        containerId: table,
        text: `提纲\nCLI 任务`,
        key: 'cli-no-undo',
        expectedRevision: p.layout().revision,
        createColumns: [],
      },
      undefined,
      { db, project: projectId, conversationId: 'conv-cli' }
    );
    assert(cliImport.ok);
    expect('undo' in cliImport ? cliImport.undo : undefined).toBeUndefined();
    // 确保前面构造的 csvText 也被用于验证领取中状态拦截。
    const preBlocked = previewCsv(db, projectId, runtime, table, csvText, {
      match: roles.instructions,
    });
    expect(preBlocked.issues.some(i => i.code === 'user_interface_required')).toBe(true);
  });

  it('超过撤销上限（5000 条记录）时不返回 undo 快照，不进入撤销栈', async ({ onTestFinished }) => {
    const ws = await createCsvTable();
    onTestFinished(ws.close);
    const { db, projectId, tableId, runtime, addCol } = ws;
    addCol('标题', 'text');

    const count = CSV_UNDO_MAX_ROWS + 1;
    const lines = new Array<string>(count + 1);
    lines[0] = '标题';
    for (let i = 0; i < count; i += 1) {
      lines[i + 1] = `大文件行-${i + 1}`;
    }
    const imported = await importCsv(db, projectId, runtime, {
      containerId: tableId,
      text: lines.join('\n'),
      key: 'over-limit',
      expectedRevision: runtime.layoutFor(tableId).revision,
      createColumns: [],
    });
    assert(imported.ok);
    expect(imported.committed).toBe(count);
    expect(imported.undo).toBeUndefined();
    // 必须真写入 5001 条才能越过上限，负载高的机器会超过默认 5 秒。
  }, 30_000);
});
