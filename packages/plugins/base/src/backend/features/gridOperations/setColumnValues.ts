import type {
  BaseSetColumnReceipt,
  BaseSetColumnRequest,
} from '../../../shared/definitions/rowWindow';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { writeRowBatch } from '../recordWrites/batch';

export async function setColumnValues(
  runtime: ReturnType<BaseRowsFor>,
  request: BaseSetColumnRequest,
  actor: { kind: 'renderer' } | { kind: 'cli'; conversationId?: string },
  signal?: AbortSignal
): Promise<BaseSetColumnReceipt> {
  const { containerId, columnId, rows, value } = request;
  if (new Set(rows.map(row => row.rowId)).size !== rows.length)
    return { ok: false, code: 'duplicate_row', message: '批量修改时，每条记录只能选择一次。' };
  const items = rows.map(row => ({
    op: 'set',
    rowId: row.rowId,
    revision: row.expectedVersion,
    cells: { [columnId]: value },
  }));
  const result = await writeRowBatch(runtime, containerId, items, 'atomic', signal, {
    db: runtime.db,
    project: runtime.projectId,
    ...(actor.kind === 'cli'
      ? { conversationId: actor.conversationId }
      : { rendererBulkColumn: columnId }),
  });
  if (!result.ok)
    return {
      ok: false,
      code: result.code,
      message: result.message,
      ...(result.failedIndex !== null && { rowId: rows[result.failedIndex].rowId }),
    };
  const receipts = result.result.receipts;
  if (!receipts) throw new Error('原子批次缺少写入回执。');
  return { ok: true, result: receipts.map(r => ({ rowId: r.id, version: r.revision })) };
}
