import type { AgentWritePlan } from '../tasks/functions/taskRules';
import type { BaseLayout } from '../baseDocument/layout';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { scanRecords } from '../rowWindow/scanRecords';
import { taskBindings } from '../tasks/bindings';
import { guardAgentChange, writeAgentPlans } from './agentGuard';
import { atomicRowLimit } from './batch';
import { createChangePreparation, InputFailure, resolveColumn } from './prepareChange';
import { writeFailureMessage } from './writeFailureMessage';

type Runtime = ReturnType<BaseRowsFor>;
export class MatchFailure extends InputFailure {
  constructor(
    code: string,
    message: string,
    fieldId: string,
    readonly rowIds?: readonly string[]
  ) {
    super(code, message, fieldId);
  }
}

export function matchingColumn(layout: BaseLayout, key: string) {
  const column = resolveColumn(layout, key);
  if (column.type !== 'text' || column.generation)
    throw new InputFailure(
      'invalid_match_column',
      '请选择已有的普通文本列来匹配记录。',
      column.columnId
    );
  return column;
}

/** 按整张表的活动行匹配，不取视图的筛选、标题或显示文字。一次只读匹配列，保留输入涉及的行。 */
export function prepareMatchedRows(
  runtime: Runtime,
  table: string,
  layout: BaseLayout,
  field: string,
  keys: readonly unknown[],
  conversationId: string | undefined
) {
  const { records } = runtime.access;
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const key of keys) {
    if (typeof key !== 'string') continue;
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  const matches = new Map<string, { id: string; revision: number }[]>();
  const where =
    seen.size === 1 && typeof keys[0] === 'string'
      ? [{ fieldId: field, kind: 'equals' as const, value: keys[0] }]
      : undefined;
  for (const row of scanRecords(records, { containerId: table, sort: { kind: 'manual' }, where }, [
    field,
  ])) {
    const value = row.values[field];
    if (typeof value !== 'string' || !seen.has(value)) continue;
    const found = matches.get(value) ?? [];
    found.push({ id: row.id, revision: row.revision });
    matches.set(value, found);
  }
  const bindings = taskBindings(runtime.db, runtime.projectId, table, layout);
  const prepare = createChangePreparation(runtime, table, layout);
  return (cells: Readonly<Record<string, unknown>>) => {
    const key = cells[field];
    if (typeof key !== 'string' || !key.trim())
      throw new MatchFailure('invalid_match_value', '匹配列必须填写非空文字。', field);
    if (repeated.has(key))
      throw new MatchFailure(
        'duplicate_match_value',
        `输入中「${key}」重复，请合并后再写入。`,
        field
      );
    const hits = matches.get(key) ?? [];
    if (hits.length > 1) {
      const ids = hits.map(hit => hit.id);
      throw new MatchFailure(
        'ambiguous_match',
        `「${key}」匹配多条记录，请先核对这些行：${ids.join('、')}。`,
        field,
        ids
      );
    }
    const hit = hits[0];
    const change = prepare(
      hit ? { op: 'set', rowId: hit.id, revision: hit.revision, cells } : { op: 'add', cells }
    );
    return guardAgentChange(
      change,
      layout,
      bindings,
      hit ? records.read(hit.id) : null,
      conversationId,
      runtime
    );
  };
}

/** 调用方从查找匹配开始就持有写锁。宿主每次最多接收 500 行，后段失败要抛出，让外层整批回滚。 */
export function commitMatchedRows(
  runtime: Runtime,
  changes: readonly AgentWritePlan[],
  signal?: AbortSignal
) {
  const receipts: { id: string; revision: number; op: 'add' | 'set' }[] = [];
  for (let start = 0; start < changes.length; start += atomicRowLimit) {
    signal?.throwIfAborted();
    const batch = writeAgentPlans(runtime, changes.slice(start, start + atomicRowLimit));
    if (batch.kind === 'rejected') {
      const index = batch.changeIndex === null ? '' : `第 ${start + batch.changeIndex + 1} 项：`;
      throw new InputFailure(batch.failure.kind, index + writeFailureMessage(batch.failure));
    }
    batch.receipts.forEach(({ id, revision }, i) =>
      receipts.push({
        id,
        revision,
        op: changes[start + i].change.kind === 'create' ? 'add' : 'set',
      })
    );
  }
  return receipts;
}
