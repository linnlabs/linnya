import type {
  SemanticRecord,
  SemanticRecordPort,
  SemanticRecordQuery,
} from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseStrandedTasks } from '../../../shared/definitions/columnOperations';
import { scanRecordPages } from '../rowWindow/scanRecords';
import type { TaskBindings } from './functions/resolveTaskBindings';
import { submissionNotes } from './handoffs';
import { assignedTo, fieldValue, strandedKind, type AgentWritePlan } from './functions/taskRules';

function notice(doing: number, review: number): BaseStrandedTasks | null {
  if (!doing && !review) return null;
  return {
    doing,
    review,
    message:
      `有 ${doing} 条进行中的任务无人领取，${review} 条待审核的任务无交付记录。` +
      '直接修改状态仅用于同步、整理和纠正。执行任务前请使用 task claim 领取，完成后使用 task submit 交付。',
  };
}

/** 只统计本次显式写状态的行。新增逐行计数，已有行以最后一次写入为准，交付记录一次按 ID 读取。 */
export function taskWriteSummary(db: PluginSqliteDatabasePort, table: string) {
  let createdDoing = 0,
    createdReview = 0;
  const doing = new Set<string>(),
    review = new Set<string>();
  function add({ change, status }: AgentWritePlan) {
    if (!status && change.kind !== 'trash') return;
    const kind = strandedKind(status?.category, !!status?.claimed, false, status?.assignee ?? null);
    if (change.kind === 'create') {
      if (kind === 'unclaimed') createdDoing++;
      if (kind === 'undelivered') createdReview++;
      return;
    }
    doing.delete(change.id);
    review.delete(change.id);
    if (kind === 'unclaimed') doing.add(change.id);
    if (kind === 'undelivered') review.add(change.id);
  }
  function fields(): { strandedTasks?: BaseStrandedTasks } {
    const delivered = review.size ? submissionNotes(db, table, [...review]).size : 0;
    const strandedTasks = notice(
      createdDoing + doing.size,
      createdReview + review.size - delivered
    );
    return strandedTasks ? { strandedTasks } : {};
  }
  return { add, fields };
}

/** 改为任务状态列时检查整张表，与普通写入共用提示，但不改变任何行。 */
export function countStrandedTasks(
  db: PluginSqliteDatabasePort,
  records: Pick<SemanticRecordPort, 'readWindow'>,
  table: string,
  bindings: TaskBindings
): BaseStrandedTasks | null {
  const assigneeColumn = bindings.roles.assignee;
  const fieldIds = [
    bindings.status.columnId,
    ...(assigneeColumn ? [assigneeColumn.columnId] : []),
  ];
  function rows(category: 'doing' | 'review') {
    const optionIds =
      bindings.status.options?.filter(o => o.category === category).map(o => o.id) ?? [];
    if (!optionIds.length) return [];
    const query: SemanticRecordQuery = {
      containerId: table,
      sort: { kind: 'manual' },
      where: [{ kind: 'any_of', fieldId: bindings.status.columnId, optionIds }],
    };
    return [...scanRecordPages(records, query, fieldIds)].flatMap(page => page.rows);
  }
  const assignee = (row: SemanticRecord) => assignedTo(fieldValue(row, assigneeColumn));
  const doing = rows('doing').filter(
    row =>
      strandedKind('doing', !!row.claimedByConversationId, false, assignee(row)) === 'unclaimed'
  ).length;
  const reviewRows = rows('review');
  const delivered = submissionNotes(
    db,
    table,
    reviewRows.map(row => row.id)
  );
  const review = reviewRows.filter(
    row => strandedKind('review', false, delivered.has(row.id), assignee(row)) === 'undelivered'
  ).length;
  return notice(doing, review);
}
