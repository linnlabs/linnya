import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { JsonValueSchema, type JsonValue } from '@app/schemas';
import type { SemanticRecordChange } from '@plugin/backend/semanticRecords';
import type {
  BaseGridCellInput,
  BaseGridChunkReceipt,
  BaseGridPasteReceipt,
} from '../../../shared/definitions/rowWindow';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { createChangePreparation, InputFailure } from '../recordWrites/prepareChange';
import { atomicRowLimit, writeRowBatch } from '../recordWrites/batch';

type SetChange = Extract<SemanticRecordChange, { kind: 'set' }>;
function groupPasteRows(cells: readonly BaseGridCellInput[]) {
  // 同一行的多个格子必须来自同一版快照，只交给记录事务一次 set。
  const rows = new Map<string, { revision: number; values: Map<string, JsonValue> }>();
  for (const { rowId, columnId, value, expectedVersion } of cells) {
    const row = rows.get(rowId) ?? {
      revision: expectedVersion,
      values: new Map<string, JsonValue>(),
    };
    if (row.revision !== expectedVersion || row.values.has(columnId))
      return {
        ok: false as const,
        code: 'invalid_input',
        message: '粘贴范围中有重复的单元格，或同一条记录的内容已更改。请重新选择范围后粘贴。',
        rowId,
        columnId,
      };
    row.values.set(columnId, value);
    rows.set(rowId, row);
  }
  return {
    ok: true as const,
    rows: Array.from(rows, ([rowId, row]) => ({
      op: 'set' as const,
      rowId,
      revision: row.revision,
      cells: Object.fromEntries(row.values),
    })),
  };
}

export async function pasteCellChunks(
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  cells: readonly BaseGridCellInput[],
  signal?: AbortSignal
): Promise<BaseGridChunkReceipt> {
  const grouped = groupPasteRows(cells);
  if (!grouped.ok) return { ...grouped, committedRows: 0 };
  const batch = await writeRowBatch(runtime, table, grouped.rows, 'chunked', signal);
  if (batch.ok) return { ok: true, result: { committedRows: batch.result.committed } };
  // 未确认的写入须重读；不能把当前批描述为已经回滚。
  if (batch.firstUncommitted === null) throw new Error(batch.message);
  return {
    ok: false,
    committedRows: batch.committed,
    code: batch.code,
    message: batch.message,
    rowId: batch.failedIndex === null ? undefined : grouped.rows[batch.failedIndex].rowId,
    columnId: 'fieldId' in batch.failure ? batch.failure.fieldId : undefined,
  };
}
export function pasteCells(
  db: PluginSqliteDatabasePort,
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  cells: readonly BaseGridCellInput[]
): BaseGridPasteReceipt {
  const reject = (
    code: string,
    message: string,
    failedRow?: string,
    failedColumn?: string
  ): BaseGridPasteReceipt => ({
    ok: false,
    code,
    message,
    cells: cells.map(({ rowId, columnId }) => ({
      rowId,
      columnId,
      code:
        (!failedRow || rowId === failedRow) && (!failedColumn || columnId === failedColumn)
          ? code
          : 'rolled_back',
    })),
  });
  const grouped = groupPasteRows(cells);
  if (!grouped.ok) return reject(grouped.code, grouped.message, grouped.rowId, grouped.columnId);
  const { rows } = grouped;
  if (!rows.length || rows.length > atomicRowLimit)
    return reject('invalid_batch_size', '每次可粘贴到 1 至 500 条记录。');
  const prepare = createChangePreparation(runtime, table, runtime.layoutFor(table));
  const changes: SetChange[] = [];
  for (const row of rows) {
    try {
      const change = prepare(row);
      if (change.kind !== 'set') throw new Error('格子编辑必须生成 set 操作。');
      changes.push(change);
    } catch (error) {
      if (error instanceof InputFailure) {
        // 这里还在准备原子批次。提示应让用户知道标出的任务和普通行都没有写入。
        const message =
          error.code === 'user_interface_required'
            ? '整批未写入：标出的任务正由对话进行中，请先逐条改它们的状态，再重新粘贴。'
            : error.message;
        return reject(error.code, message, row.rowId, error.fieldId);
      }
      throw error;
    }
  }
  // 周期可能被宿主重新计算。与写入共用事务读回，逐格回执才对应同一提交版本。
  const result = createWorkspaceWriteTransaction(db, () => {
    const batch = runtime.access.records.writeBatch(changes);
    if (batch.kind === 'rejected') return batch;
    const written = new Map(
      batch.receipts.map(({ id, revision }) => {
        const row = runtime.access.records.read(id);
        if (!row || row.revision !== revision) throw new Error('无法确认刚刚粘贴的内容，请刷新后核对记录。');
        return [id, row] as const;
      })
    );
    return { ...batch, written };
  })();
  if (result.kind === 'rejected') {
    const { failure, changeIndex } = result;
    return reject(
      failure.kind,
      '粘贴未成功，所选单元格均未更改。',
      changeIndex === null ? undefined : changes[changeIndex].id,
      'fieldId' in failure ? failure.fieldId : undefined
    );
  }

  return {
    ok: true,
    result: cells.map(({ rowId, columnId }) => {
      const row = result.written.get(rowId);
      if (!row) throw new Error('无法确认这条记录的粘贴结果，请刷新后核对。');
      return {
        rowId,
        columnId,
        version: row.revision,
        value: JsonValueSchema.parse(
          Object.prototype.hasOwnProperty.call(row.values, columnId) ? row.values[columnId] : null
        ),
      };
    }),
  };
}
