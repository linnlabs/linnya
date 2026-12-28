import type { HandledProjectWorkItem } from '@plugin/backend/pluginContribution';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { OpenBaseRecords } from '../../adapters/baseHost';
import { recordTitle } from '../rowWindow/relationTitles';
import type { TaskBindings } from '../tasks/functions/resolveTaskBindings';
import { userReviewNote } from '../tasks/functions/reviewNotes';
import { assignedTo, categoryOf, fieldValue } from '../tasks/functions/taskRules';
import { taskScope } from '../tasks/query';
import { latestReturnedRowIds, readUserReviews } from '../tasks/reviews';

const outcomes = { approve: 'approved', return: 'returned', reclaim: 'reclaimed', cancel: 'cancelled' } as const;

function tableHistory(
  db: PluginSqliteDatabasePort, records: SemanticRecordPort, projectId: string, documentId: string,
  fields: TaskBindings, before: number, limit: number
): HandledProjectWorkItem[] {
  const items: HandledProjectWorkItem[] = [];
  const titleFields = fields.titleId ? [fields.titleId] : [];
  // 审核可能指向已回收的行，按可打开的条目确定边界。多看一条，确认同一毫秒的批量操作是否已读完。
  for (let offset = 0; ; offset += limit) {
    const reviews = readUserReviews(db, documentId, before, limit + 1, offset);
    const next = reviews.length > limit ? reviews.pop() : undefined;
    const ids = [...new Set(reviews.map(review => review.rowId))];
    const rows = new Map(records.readRows(documentId, ids, titleFields).map(row => [row.id, row]));
    for (const review of reviews) {
      const row = rows.get(review.rowId);
      if (!row) continue;
      items.push({
        id: `${documentId}:${row.id}:${review.version}`, projectId, documentId, recordId: row.id,
        at: review.at, title: recordTitle(row, fields.titleId) ?? null,
        outcome: outcomes[review.action], note: userReviewNote(review.action, review.note),
      });
    }
    const boundary = items[limit - 1];
    if (!next || (boundary && next.at < boundary.at)) break;
  }

  const assignee = fields.roles.assignee;
  if (!assignee) return items;
  // 退回可以由 Agent 发起。完成必须是用户本人最后一次改状态，不能把 Agent 同步状态算给负责人。
  const returned = latestReturnedRowIds(db, documentId);
  if (!returned.length) return items;
  const done = records.readRows(documentId, returned, [...titleFields, fields.status.columnId, assignee.columnId])
    .filter(row => categoryOf(fields, row) === 'done' && assignedTo(fieldValue(row, assignee))?.kind === 'user');
  const changed = records.readValuesChangedAt(done.map(row => row.id), fields.status.columnId, 'user');
  for (const row of done) {
    const at = changed.get(row.id);
    if (at === undefined || at >= before) continue;
    items.push({
      id: `${documentId}:${row.id}:completed:${at}`, projectId, documentId, recordId: row.id,
      at, title: recordTitle(row, fields.titleId) ?? null, outcome: 'completed', note: null,
    });
  }
  return items;
}

export function readHandledWorkItems(
  db: PluginSqliteDatabasePort, open: OpenBaseRecords, projectIds: readonly string[], before: number, limit: number
): HandledProjectWorkItem[] {
  return db.transaction(() => {
    const items: HandledProjectWorkItem[] = [];
    for (const projectId of projectIds) {
      const { records } = open({ db, projectId });
      const scope = taskScope(db, projectId, records);
      for (const table of scope.tables) {
        const fields = scope.bindings(table);
        if (fields) items.push(...tableHistory(db, records, projectId, table, fields, before, limit));
      }
    }
    items.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
    const boundary = items[limit - 1];
    return boundary ? items.filter(item => item.at >= boundary.at) : items;
  }).deferred();
}
