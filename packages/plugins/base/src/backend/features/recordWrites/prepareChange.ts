import { statusEditProblem } from '../tasks/statusEdit';
import { selfPrerequisiteProblem } from '../tasks/functions/selfPrerequisite';
import { JsonValueSchema } from '@app/schemas';
import type {
  SemanticRecord,
  SemanticRecordChange,
  SemanticRecordPort,
} from '@plugin/backend/semanticRecords';
import { z } from 'zod';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { baseColumnTypes } from '../columnTypes';
import { columnContext } from '../baseDocument/columns';
import type { BaseLayout } from '../baseDocument/layout';
import { InputFailure } from './inputFailure';
export { InputFailure } from './inputFailure';
import { assertNoSourceColumnLocks } from '../ingest/locks';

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
  if (last.kind !== 'page') throw new Error('无法读取表尾位置。');
  return last.rows[0]?.positionKey ?? '';
}
/** 记录位置键可由别的入口生成；任意已有键都可以在其后追加一段有序的十进制尾数。 */
export function appendPositions(records: SemanticRecordPort, containerId: string) {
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
/**
 * 按格子键找本表的列：先认字段 ID，再认本表唯一的列名。
 * 接受能唯一解析的列名，命令不需要先读取结构再生成名称到 ID 的映射。
 * 找不到或重名时把现有列名放进报错，调用方据此改正，不用再读一次结构。
 */
export function resolveColumn(layout: BaseLayout, key: string) {
  const byId = layout.columns.find(col => col.columnId === key);
  if (byId) return byId;
  const named = layout.columns.filter(col => col.label === key);
  if (named.length === 1) return named[0];
  throw new InputFailure(
    'invalid_cell',
    named.length
      ? `本表有 ${named.length} 列名为“${key}”，请改用字段 ID。`
      : `本表中未找到列“${key}”。现有列名为${layout.columns.map(col => `「${col.label}」`).join('、')}。`,
    key
  );
}
export function createCellPreparation(runtime: Runtime, layout: BaseLayout) {
  // 每批用同一份字段选项解析所有输入，避免每一格都向宿主重新读取定义。
  const contexts = new Map<string, ReturnType<typeof columnContext>>();
  return (key: string, value: unknown) => {
    const col = resolveColumn(layout, key);
    const field = col.columnId;
    const context = contexts.get(field) ?? columnContext(runtime.access, col);
    contexts.set(field, context);
    const result = baseColumnTypes[col.type].parse(value, context);
    if (!result.ok) throw new InputFailure('invalid_cell', result.message, field);
    return [field, { value: result.value }] as const;
  };
}
export function createChangePreparation(
  runtime: Runtime,
  table: string,
  layout: BaseLayout,
  // 批量改格要先列出所有需要人确认的领取，确认后用同一行的全部格值一次交给宿主。
  onClaimEnd?: (row: SemanticRecord, columnId: string) => void
) {
  const position = appendPositions(runtime.access.records, table);
  const prepareCell = createCellPreparation(runtime, layout);
  return (raw: unknown): SemanticRecordChange => {
    const parsed = operation.safeParse(raw);
    if (!parsed.success) {
      // 判别键不匹配时 schema 没有分支详情，直接从命令定义列出允许的操作。
      if (parsed.error.issues.some(issue => issue.path[0] === 'op'))
        throw new InputFailure(
          'invalid_input',
          `op 只能是 ${operation.options.map(o => o.shape.op.value).join('、')}。`
        );
      throw parsed.error;
    }
    const item = parsed.data;
    const row = item.op === 'add' ? null : runtime.access.records.read(item.rowId);
    if (item.op !== 'add') {
      if (!row || row.containerId !== table)
        throw new InputFailure('record_unavailable', '此记录已不在本表中。');
      if (onClaimEnd && item.op === 'set') {
        if (row.inTrash) throw new InputFailure('record_unavailable', '记录已移入回收站。');
        if (row.revision !== item.revision)
          throw new InputFailure('revision_conflict', '记录已被修改。');
      }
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
    const entries = Object.entries(item.cells).map(([key, value]) => prepareCell(key, value));
    const writes = Object.fromEntries(entries);
    if (row) {
      const loop = selfPrerequisiteProblem(layout, row.id, writes);
      if (loop) throw new InputFailure(loop.code, loop.message, loop.fieldId);
    }
    if (runtime.projectTasks && row?.claimedByConversationId) {
      const values = Object.fromEntries(entries.map(([id, cell]) => [id, cell.value]));
      const problem = statusEditProblem(layout, row, values);
      if (problem) {
        if (!onClaimEnd)
          throw new InputFailure('user_interface_required', problem.message, problem.fieldId);
        onClaimEnd(row, problem.fieldId);
      }
    }
    const change: SemanticRecordChange =
      item.op === 'add'
        ? {
            kind: 'create',
            containerId: table,
            expectedRevision: 0,
            positionKey: position(item.positionKey),
            cells: writes,
          }
        : { kind: 'set', id: item.rowId, expectedRevision: item.revision, cells: writes };
    assertNoSourceColumnLocks(runtime.db, table, layout, change);
    return change;
  };
}
