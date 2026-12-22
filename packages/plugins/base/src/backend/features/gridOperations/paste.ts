import { conflictCells, uniqueIssues, uniqueOccupant } from '../recordWrites/uniqueConflicts';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseUniqueConflict } from '../../../shared/definitions/view';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { JsonValueSchema, type JsonValue } from '@app/schemas';
import { MAX_BULK_EDIT_ROWS } from '../../../shared/definitions/rowWindow';
import type { BaseClaimEndOptions } from '../../../shared/definitions/tasks';
import { taskBindings } from '../tasks/functions/resolveTaskBindings';
import { endClaimByStatusEdit } from '../tasks/statusEdit';
import { recordTitle, titleField } from '../rowWindow/relationTitles';
import { writeFailureMessage } from '../recordWrites/writeFailureMessage';
import type {
  SemanticRecordChange,
  SemanticRecordWriteFailure,
} from '@plugin/backend/semanticRecords';
import type {
  BaseGridCellChunkInput,
  BaseGridCellInput,
  BaseGridChunkReceipt,
  BaseGridPasteReceipt,
} from '../../../shared/definitions/rowWindow';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { createChangePreparation, InputFailure } from '../recordWrites/prepareChange';
import { atomicRowLimit, writeRowBatch } from '../recordWrites/batch';
import { resolveExpectedRevision } from './resolveExpectedRevision';

type SetChange = Extract<SemanticRecordChange, { kind: 'set' }>;
function groupPasteRows(cells: readonly BaseGridCellInput[]) {
  // 同一行的多个格子必须来自同一版快照，只交给记录事务一次 set。
  const rows = new Map<
    string,
    {
      revision: number;
      values: Map<string, JsonValue>;
      expectedValues: Map<string, JsonValue | undefined>;
    }
  >();
  for (const { rowId, columnId, value, expectedVersion, expectedValue } of cells) {
    const row = rows.get(rowId) ?? {
      revision: expectedVersion,
      values: new Map<string, JsonValue>(),
      expectedValues: new Map<string, JsonValue | undefined>(),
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
    row.expectedValues.set(columnId, expectedValue);
    rows.set(rowId, row);
  }
  return {
    ok: true as const,
    rows: Array.from(rows, ([rowId, row]) => ({
      op: 'set' as const,
      rowId,
      revision: row.revision,
      cells: Object.fromEntries(row.values),
      expectedValues: Array.from(row.expectedValues, ([columnId, expectedValue]) => ({
        columnId,
        expectedValue,
      })),
    })),
  };
}

export async function pasteCellChunks(
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  cells: readonly BaseGridCellChunkInput[],
  signal?: AbortSignal
): Promise<BaseGridChunkReceipt> {
  const grouped = groupPasteRows(cells);
  if (!grouped.ok) return { ...grouped, committedRows: 0 };
  const batch = await writeRowBatch(
    runtime,
    table,
    grouped.rows.map(({ op, rowId, revision, cells }) => ({ op, rowId, revision, cells })),
    'chunked',
    signal
  );
  if (batch.ok) return { ok: true, result: { committedRows: batch.result.committed } };
  // 未确认的写入须重读；不能把当前批描述为已经回滚。
  if (batch.firstUncommitted === null) throw new Error(batch.message);
  return {
    ok: false,
    committedRows: batch.committed,
    ...(batch.conflict && { conflict: batch.conflict }),
    ...(batch.conflicts && { conflicts: conflictCells(batch.conflicts) }),
    code: batch.code,
    message: batch.message,
    rowId: batch.failedIndex === null ? undefined : grouped.rows[batch.failedIndex].rowId,
    columnId: 'fieldId' in batch.failure ? batch.failure.fieldId : undefined,
  };
}
export interface GridClaimConfirmation {
  readonly event?: unknown;
  readonly claimEnds?: Readonly<Record<string, BaseClaimEndOptions>>;
}

class GridWriteRejected extends Error {
  constructor(
    readonly rowId: string | undefined,
    readonly failure: SemanticRecordWriteFailure
  ) {
    super(writeFailureMessage(failure));
  }
}

/** 批量设值、粘贴、填充和撤销共用。逐行授权与普通行的分段写入必须在同一写锁内全部成功。 */
export function pasteCells(
  db: PluginSqliteDatabasePort,
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  cells: readonly BaseGridCellInput[],
  confirmation?: GridClaimConfirmation
): BaseGridPasteReceipt {
  const problems = new Map<string, InputFailure>();
  const duplicates = new Map<string, Set<string>>();
  function reject(
    code: string,
    message: string,
    conflict?: BaseUniqueConflict
  ): BaseGridPasteReceipt {
    return {
      ok: false,
      code,
      message,
      ...(conflict && { conflict }),
      cells: cells.map(({ rowId, columnId }) => {
        if (duplicates.size)
          return {
            rowId,
            columnId,
            code: duplicates.get(rowId)?.has(columnId) ? 'unique_conflict' : 'rolled_back',
          };
        const issue = problems.get(rowId);
        const failed = issue && (!issue.fieldId || issue.fieldId === columnId);
        return {
          rowId,
          columnId,
          code: failed ? issue.code : problems.size ? 'rolled_back' : code,
        };
      }),
    };
  }
  const grouped = groupPasteRows(cells);
  if (!grouped.ok) {
    problems.set(grouped.rowId, new InputFailure(grouped.code, grouped.message, grouped.columnId));
    return reject(grouped.code, grouped.message);
  }
  const { rows } = grouped;
  const { records } = runtime.access;
  try {
    return createWorkspaceWriteTransaction(db, (): BaseGridPasteReceipt => {
      const layout = runtime.layoutFor(table);
      // 只有同一任务状态列的大批设值及其撤销能超过普通矩形粘贴上限。
      if (!rows.length || rows.length > atomicRowLimit) {
        const statusId = taskBindings(layout)?.status.columnId;
        if (
          !rows.length ||
          rows.length > MAX_BULK_EDIT_ROWS ||
          !statusId ||
          cells.some(c => c.columnId !== statusId)
        )
          return reject('invalid_batch_size', '每次可粘贴到 1 至 500 条记录。');
      }
      const endings = new Map<string, { title: string | undefined; columnId: string }>();
      const title = titleField(layout.columns);
      const prepare = createChangePreparation(runtime, table, layout, (row, columnId) => {
        endings.set(row.id, { columnId, title: recordTitle(row, title) });
      });
      const changes: SetChange[] = [];
      for (const row of rows) {
        try {
          const change = prepare({
            op: row.op,
            rowId: row.rowId,
            revision: resolveExpectedRevision(
              records,
              row.rowId,
              row.revision,
              row.expectedValues
            ),
            cells: row.cells,
          });
          if (change.kind !== 'set') throw new Error('编辑单元格须使用 set 操作。');
          changes.push(change);
        } catch (error) {
          if (!(error instanceof InputFailure)) throw error;
          problems.set(row.rowId, error);
        }
      }
      const conflicts = uniqueIssues(runtime, table, layout, changes);
      if (conflicts.length) {
        for (const { rowId, fieldId } of conflicts) {
          if (!rowId) continue;
          const fields = duplicates.get(rowId) ?? new Set<string>();
          fields.add(fieldId);
          duplicates.set(rowId, fields);
        }
        const conflictId = conflicts.find(conflict => conflict.conflictId)?.conflictId;
        return reject(
          'unique_conflict',
          conflicts[0].message,
          conflictId ? uniqueOccupant(records, layout, conflictId) : undefined
        );
      }
      // 先报所有真实冲突，整批可写时才请求一次确认。屏幕外的行也按数据库中的领取状态判断。
      if (!problems.size) {
        for (const [rowId, { columnId }] of endings) {
          if (!confirmation?.claimEnds?.[rowId])
            problems.set(
              rowId,
              new InputFailure('user_interface_required', '请确认结束所选任务的领取。', columnId)
            );
        }
      }
      const first = problems.values().next().value;
      if (first) return reject(first.code, first.message);
      const ordinary = changes.filter(change => !endings.has(change.id));
      for (let offset = 0; offset < ordinary.length; offset += atomicRowLimit) {
        const part = ordinary.slice(offset, offset + atomicRowLimit);
        const batch = records.writeBatch(part);
        if (batch.kind === 'rejected')
          throw new GridWriteRejected(
            batch.changeIndex === null ? undefined : part[batch.changeIndex].id,
            batch.failure
          );
      }
      for (const change of changes) {
        const end = endings.get(change.id);
        if (!end) continue;
        const column = layout.columns.find(col => col.columnId === end.columnId);
        const result = endClaimByStatusEdit(
          db,
          records,
          confirmation?.event,
          {
            containerId: table,
            rowId: change.id,
            expectedRevision: change.expectedRevision,
            title: end.title,
            cells: change.cells,
            label: column?.options?.find(option => option.id === change.cells[end.columnId].value)
              ?.name,
          },
          confirmation?.claimEnds?.[change.id]
        );
        if (result.kind !== 'written') throw new GridWriteRejected(change.id, result);
      }
      // 周期可能被宿主重新计算。与写入共用事务读回，逐格回执才对应同一提交版本。
      const written = new Map(changes.map(({ id }) => [id, records.read(id)]));
      return {
        ok: true,
        result: cells.map(({ rowId, columnId }) => {
          const row = written.get(rowId);
          if (!row) throw new Error('无法确认此记录的粘贴结果，请刷新后核对。');
          return {
            rowId,
            columnId,
            version: row.revision,
            value: JsonValueSchema.parse(row.values[columnId] ?? null),
          };
        }),
      };
    })();
  } catch (error) {
    if (!(error instanceof GridWriteRejected)) throw error;
    const { failure, rowId } = error;
    if (rowId)
      problems.set(
        rowId,
        new InputFailure(
          failure.kind,
          error.message,
          'fieldId' in failure ? failure.fieldId : undefined
        )
      );
    const conflict =
      failure.kind === 'unique_conflict'
        ? uniqueOccupant(
            runtime.access.records,
            runtime.layoutFor(table),
            failure.conflictId
          )
        : undefined;
    return reject(failure.kind, error.message, conflict);
  }
}
