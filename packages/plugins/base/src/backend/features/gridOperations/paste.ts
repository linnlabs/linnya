import { JsonValueSchema, type JsonValue } from '@app/schemas';
import type { SemanticRecordChange } from '@plugin/backend/semanticRecords';
import type {
  BaseGridCellInput,
  BaseGridPasteReceipt,
} from '../../../shared/definitions/rowWindow';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { createChangePreparation, InputFailure } from '../recordWrites/prepareChange';
import { publishCommittedRows } from '../recordWrites/commit';

type SetChange = Extract<SemanticRecordChange, { kind: 'set' }>;
export function pasteCells(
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
  // 同一行的多个格子必须来自同一版快照，只交给记录事务一次 set。
  const rows = new Map<string, { revision: number; values: Map<string, JsonValue> }>();
  for (const { rowId, columnId, value, expectedVersion } of cells) {
    const row = rows.get(rowId) ?? {
      revision: expectedVersion,
      values: new Map<string, JsonValue>(),
    };
    if (row.revision !== expectedVersion || row.values.has(columnId))
      return reject('invalid_input', '批次含有重复单元格或同一行的多个期望版本。', rowId, columnId);
    row.values.set(columnId, value);
    rows.set(rowId, row);
  }
  if (!rows.size || rows.size > 500)
    return reject('invalid_batch_size', '一次粘贴需要 1 至 500 个不同的行。');
  const prepare = createChangePreparation(runtime, table, runtime.layoutFor(table));
  const changes: SetChange[] = [];
  for (const [rowId, row] of rows) {
    try {
      const change = prepare({
        op: 'set',
        rowId,
        revision: row.revision,
        cells: Object.fromEntries(row.values),
      });
      if (change.kind !== 'set') throw new Error('格子编辑必须生成 set 操作。');
      changes.push(change);
    } catch (error) {
      if (error instanceof InputFailure)
        return reject(error.code, error.message, rowId, error.fieldId);
      throw error;
    }
  }
  const result = runtime.access.records.writeBatch(changes);
  if (result.kind === 'rejected') {
    const { failure, changeIndex } = result;
    return reject(
      failure.kind,
      `格子未写入（${failure.kind}）。`,
      changeIndex === null ? undefined : changes[changeIndex].id,
      'fieldId' in failure ? failure.fieldId : undefined
    );
  }
  publishCommittedRows(runtime, table, changes, result.receipts);
  const written = new Map(
    changes.map((change, i) => [change.id, { change, version: result.receipts[i].revision }])
  );
  return {
    ok: true,
    result: cells.map(({ rowId, columnId }) => {
      const row = written.get(rowId);
      if (!row) throw new Error('提交回执缺少行。');
      return {
        rowId,
        columnId,
        version: row.version,
        value: JsonValueSchema.parse(row.change.cells[columnId].value),
      };
    }),
  };
}
