import { createRecordUniquePort } from '@plugin/backend/semanticFields';
import { uniqueMessage } from './uniqueConflicts';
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
    readonly rowIds?: readonly string[],
    readonly inputIndices?: readonly number[]
  ) {
    super(code, message, fieldId);
  }
}

export function matchingColumn(layout: BaseLayout, key: string) {
  const column = resolveColumn(layout, key);
  if ((!column.unique && column.type !== 'text') || column.generation)
    throw new InputFailure(
      'invalid_match_column',
      '请选择普通文本列或已开启“不允许重复”的列匹配记录。',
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
  const unique = layout.columns.find(c => c.columnId === field)?.unique;
  const indexed = unique
    ? createRecordUniquePort(runtime.db, runtime.projectId, table).lookup(field, keys)
    : undefined;
  const normalized = keys.map((value, i) =>
    indexed ? indexed[i]?.key : typeof value === 'string' ? value : undefined
  );
  const repeated = new Map<string, number[]>();
  const first = new Map<string, number>();
  const matches = new Map<string, { id: string; revision: number }[]>();
  for (const [i, key] of normalized.entries()) {
    if (key === undefined) continue;
    const previous = first.get(key);
    if (previous === undefined) first.set(key, i);
    else {
      const indices = repeated.get(key) ?? [previous];
      indices.push(i);
      repeated.set(key, indices);
    }
    const owner = indexed?.[i]?.owner;
    if (owner) matches.set(key, [owner]);
  }
  // 未设置唯一的旧文本列继续按原文匹配，保留一键多行的歧义报告。
  if (!indexed) {
    const where =
      first.size === 1 && typeof keys[0] === 'string'
        ? [{ fieldId: field, kind: 'equals' as const, value: keys[0] }]
        : undefined;
    for (const row of scanRecords(
      records,
      { containerId: table, sort: { kind: 'manual' }, where },
      [field]
    )) {
      const value = row.values[field];
      if (typeof value !== 'string' || !first.has(value)) continue;
      const found = matches.get(value) ?? [];
      found.push({ id: row.id, revision: row.revision });
      matches.set(value, found);
    }
  }
  const bindings = taskBindings(runtime.db, runtime.projectId, table, layout);
  const prepare = createChangePreparation(runtime, table, layout);
  return (cells: Readonly<Record<string, unknown>>, index: number) => {
    const key = normalized[index];
    if (typeof key !== 'string' || !key.trim())
      throw new MatchFailure('invalid_match_value', '匹配列必须填写非空值。', field);
    if (repeated.has(key))
      throw new MatchFailure(
        'duplicate_match_value',
        `输入中「${key}」重复，请合并后再写入。`,
        field,
        undefined,
        repeated.get(key)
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
  table: string,
  changes: readonly AgentWritePlan[],
  signal?: AbortSignal
) {
  const receipts: { id: string; revision: number; op: 'add' | 'set' }[] = [];
  for (let start = 0; start < changes.length; start += atomicRowLimit) {
    signal?.throwIfAborted();
    const batch = writeAgentPlans(runtime, changes.slice(start, start + atomicRowLimit));
    if (batch.kind === 'rejected') {
      const index = batch.changeIndex === null ? '' : `第 ${start + batch.changeIndex + 1} 项：`;
      const failure = batch.failure;
      const message =
        failure.kind === 'unique_conflict'
          ? uniqueMessage(
              runtime.access.records,
              runtime.layoutFor(table),
              failure.fieldId,
              failure.conflictId
            )
          : writeFailureMessage(failure);
      throw new InputFailure(
        failure.kind,
        index + message,
        'fieldId' in failure ? failure.fieldId : undefined
      );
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
