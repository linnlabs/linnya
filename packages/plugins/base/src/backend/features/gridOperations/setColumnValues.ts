import type { BaseStrandedTasks } from '../../../shared/definitions/columnOperations';
import type {
  BaseSetColumnReceipt,
  BaseSetColumnRequest,
} from '../../../shared/definitions/rowWindow';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { pasteCells, type GridClaimConfirmation } from './paste';
import { writeRowBatch } from '../recordWrites/batch';

export async function setColumnValues(
  runtime: ReturnType<BaseRowsFor>,
  request: BaseSetColumnRequest,
  actor: ({ kind: 'renderer' } & GridClaimConfirmation) | { kind: 'cli'; conversationId?: string },
  signal?: AbortSignal
): Promise<BaseSetColumnReceipt & { strandedTasks?: BaseStrandedTasks }> {
  const { containerId, columnId, rows, value } = request;
  if (new Set(rows.map(row => row.rowId)).size !== rows.length)
    return { ok: false, code: 'duplicate_row', message: '批量修改时，每条记录只能选择一次。' };
  if (actor.kind === 'renderer') {
    const column = runtime.layoutFor(containerId).columns.find(col => col.columnId === columnId);
    if (column?.generation)
      return { ok: false, code: 'generated_column_readonly', message: '生成列不可批量修改。' };
    const result = pasteCells(
      runtime.db,
      runtime,
      containerId,
      rows.map(row => ({ ...row, columnId, value })),
      actor
    );
    if (result.ok)
      return { ok: true, result: result.result.map(({ rowId, version }) => ({ rowId, version })) };
    const issues = result.cells
      .filter(cell => cell.code !== 'rolled_back')
      .map(({ rowId, code }) => ({ rowId, code }));
    return {
      ok: false,
      code: result.code,
      message: result.message,
      ...(result.conflict && { conflict: result.conflict }),
      rowId: issues[0]?.rowId,
      issues,
    };
  }
  const items = rows.map(row => ({
    op: 'set',
    rowId: row.rowId,
    revision: row.expectedVersion,
    cells: { [columnId]: value },
  }));
  const result = await writeRowBatch(runtime, containerId, items, 'atomic', signal, {
    db: runtime.db,
    project: runtime.projectId,
    conversationId: actor.conversationId,
  });
  if (!result.ok)
    return {
      ok: false,
      code: result.code,
      message: result.message,
      ...(result.failedIndex !== null && { rowId: rows[result.failedIndex].rowId }),
      ...(result.conflicts && {
        issues: result.conflicts.flatMap(issue =>
          issue.rowId ? [{ rowId: issue.rowId, code: result.code }] : []
        ),
      }),
    };
  const receipts = result.result.receipts;
  if (!receipts) throw new Error('原子批次缺少写入回执。');
  // set-column 的 result 一直是数组。提示放在 CLI 回执外层，保持原有逐行结果。
  return {
    ok: true,
    result: receipts.map(r => ({ rowId: r.id, version: r.revision })),
    ...(result.result.strandedTasks && { strandedTasks: result.result.strandedTasks }),
  };
}
