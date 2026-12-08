import { statusEditProblem } from '../tasks/statusEdit';
import { JsonValueSchema } from '@app/schemas';
import type { SemanticRecordChange, SemanticRecordPort } from '@plugin/backend/semanticRecords';
import { z } from 'zod';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { baseColumnTypes } from '../columnTypes';
import { columnContext } from '../baseDocument/columns';
import type { BaseLayout } from '../baseDocument/layout';

const id = z.string().min(1),
  revision = z.int().nonnegative(),
  cells = z.record(id, JsonValueSchema);
const operation = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), cells, positionKey: id.optional() }),
  z.strictObject({ op: z.literal('set'), rowId: id, revision, cells }),
  z.strictObject({ op: z.literal('delete'), rowId: id, revision }),
  z.strictObject({ op: z.literal('restore'), rowId: id, revision }),
  z.strictObject({ op: z.literal('move'), rowId: id, revision, positionKey: id }),
]);
type Runtime = ReturnType<BaseRowsFor>;

export function nextAppendKey(tail: string) {
  const suffix = /\d{10}$/u.exec(tail)?.[0];
  return suffix && suffix !== '9999999999'
    ? tail.slice(0, -10) + String(Number(suffix) + 1).padStart(10, '0')
    : tail + '0000000001';
}
export function lastPositionKey(records: SemanticRecordPort, containerId: string) {
  const last = records.readWindow({
    query: { containerId, sort: { kind: 'manual' } },
    fieldIds: [],
    limit: 1,
    start: { kind: 'last' },
  });
  if (last.kind !== 'page') throw new Error('无法读取表尾位置');
  return last.rows[0]?.positionKey ?? '';
}
/** 记录位置键可由别的入口生成；任意已有键都可以在其后追加一段有序的十进制尾数。 */
function appendPositions(records: SemanticRecordPort, containerId: string) {
  let tail: string | undefined,
    explicitMax = '';
  return (explicit?: string) => {
    if (explicit !== undefined) {
      if (Buffer.compare(Buffer.from(explicit), Buffer.from(explicitMax)) > 0)
        explicitMax = explicit;
      return explicit;
    }
    if (tail === undefined) {
      tail = lastPositionKey(records, containerId);
    }
    if (Buffer.compare(Buffer.from(explicitMax), Buffer.from(tail)) > 0) tail = explicitMax;
    tail = nextAppendKey(tail);
    return tail;
  };
}
export class InputFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly fieldId?: string
  ) {
    super(message);
  }
}
export function createChangePreparation(runtime: Runtime, table: string, layout: BaseLayout) {
  const position = appendPositions(runtime.access.records, table);
  const columns = new Map(layout.columns.map(col => [col.columnId, col]));
  // 每批用同一份字段选项解析所有输入，避免每一格都向宿主重新读取定义。
  const contexts = new Map<string, ReturnType<typeof columnContext>>();
  return (raw: unknown): SemanticRecordChange => {
    const item = operation.parse(raw);
    const row = item.op === 'add' ? null : runtime.access.records.read(item.rowId);
    if (item.op !== 'add') {
      if (!row || row.containerId !== table)
        throw new InputFailure('record_unavailable', '这条记录已不在这张表中。');
      if (item.op === 'restore' || item.op === 'delete')
        return {
          kind: item.op === 'delete' ? 'trash' : 'restore',
          id: item.rowId,
          expectedRevision: item.revision,
        };
      if (item.op === 'move')
        return {
          kind: 'move',
          id: item.rowId,
          expectedRevision: item.revision,
          positionKey: position(item.positionKey),
        };
    }
    const entries = Object.entries(item.cells).map(([field, value]) => {
      const col = columns.get(field);
      if (!col) throw new InputFailure('invalid_cell', '这张表中没有这一列。', field);
      const context = contexts.get(field) ?? columnContext(runtime.access, col);
      contexts.set(field, context);
      const result = baseColumnTypes[col.type].parse(value, context);
      if (!result.ok) throw new InputFailure('invalid_cell', result.message, field);
      return [field, { value: result.value }] as const;
    });
    const writes = Object.fromEntries(entries);
    if (runtime.projectTasks && row?.claimedByConversationId) {
      const values = Object.fromEntries(entries.map(([id, cell]) => [id, cell.value]));
      const problem = statusEditProblem(runtime.db, runtime.projectId, layout, row, values);
      if (problem)
        throw new InputFailure('user_interface_required', problem.message, problem.fieldId);
    }
    return item.op === 'add'
      ? {
          kind: 'create',
          containerId: table,
          expectedRevision: 0,
          positionKey: position(item.positionKey),
          cells: writes,
        }
      : { kind: 'set', id: item.rowId, expectedRevision: item.revision, cells: writes };
  };
}
