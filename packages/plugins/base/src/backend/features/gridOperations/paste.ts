import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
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
  // 周期可能被宿主重新计算。与写入共用事务读回，逐格回执才对应同一提交版本。
  const result = createWorkspaceWriteTransaction(db, () => {
    const batch = runtime.access.records.writeBatch(changes);
    if (batch.kind === 'rejected') return batch;
    const written = new Map(
      batch.receipts.map(({ id, revision }) => {
        const row = runtime.access.records.read(id);
        if (!row || row.revision !== revision) throw new Error('记录回执与事务中的行版本不一致。');
        return [id, row] as const;
      })
    );
    return { ...batch, written };
  })();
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
  return {
    ok: true,
    result: cells.map(({ rowId, columnId }) => {
      const row = result.written.get(rowId);
      if (!row) throw new Error('提交回执缺少行。');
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
