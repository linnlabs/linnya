import { submissionNotes } from './handoffs';
import { compileRecordQuery } from '../recordQuery';
import type {
  SemanticRecord,
  SemanticRecordCursor,
  SemanticRecordPort,
} from '@plugin/backend/semanticRecords';
import { listWorkspaceDocumentIds } from '@plugin/backend/workspaceDocumentProjection';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { readLayout } from '../baseDocument/content';
import { taskBindings } from './bindings';
import { TaskFailure, type TaskBindings } from './functions/resolveTaskBindings';
import {
  candidateProblem,
  assignedTo,
  categoryOf,
  fieldValue,
  type TaskCaller,
} from './functions/taskRules';
import { latestPageReviews } from './reviews';

export function taskScope(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort
) {
  const tables = new Set(listWorkspaceDocumentIds(db, { projectId: project, nodeType: 'base' }));
  const cache = new Map<string, TaskBindings | null>();
  function bindings(table: string) {
    if (!tables.has(table)) return null;
    if (!cache.has(table))
      cache.set(table, taskBindings(db, project, table, readLayout(db, table)));
    return cache.get(table) ?? null;
  }
  function requireBindings(table: string) {
    const result = bindings(table);
    if (!result)
      throw new TaskFailure('not_task_table', '请先将本表的状态角色绑定到带类别的单选列。');
    return result;
  }
  function claimProblem(row: SemanticRecord, fields: TaskBindings, caller: TaskCaller) {
    const problem = candidateProblem(fields, row, caller);
    if (problem) return problem;
    const before = fields.roles.prerequisites;
    const blockers = before
      ? records.readTargets(row.id, before.columnId).filter(edge => {
          if (edge.state !== 'active' || edge.target.kind !== 'record') return true;
          const prerequisite = records.read(edge.target.id);
          const target = prerequisite && bindings(prerequisite.containerId);
          return !prerequisite || !target || categoryOf(target, prerequisite) !== 'done';
        })
      : [];
    if (blockers.length)
      return new TaskFailure(
        'prerequisites_incomplete',
        `前置未完成或已不可用：${blockers.map(b => b.target.id).join('、')}`
      );
    const output = fields.roles.outputs;
    for (const edge of output ? records.readTargets(row.id, output.columnId) : []) {
      if (edge.target.kind !== 'document' || edge.state !== 'active') continue;
      for (const incoming of records.readBacklinks(edge.target)) {
        if (incoming.id === row.id) continue;
        const other = records.read(incoming.id),
          target = other && bindings(other.containerId);
        if (
          other &&
          target &&
          target.roles.outputs?.columnId === incoming.fieldId &&
          categoryOf(target, other) === 'doing'
        )
          return new TaskFailure(
            'output_busy',
            `产出 ${edge.target.id} 正由任务 ${other.id} 使用。`
          );
      }
    }
    return null;
  }
  return { tables, bindings, requireBindings, claimProblem };
}
export type TaskListing = 'list' | 'next' | 'mine' | 'waiting';
export function queryTasks(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort,
  mode: TaskListing,
  caller: TaskCaller,
  table?: string,
  viewId?: string
) {
  return db
    .transaction(() => {
      const scope = taskScope(db, project, records);
      const results = [];
      const tables = table ? [table] : scope.tables;
      for (const id of tables) {
        const fields = table ? scope.requireBindings(id) : scope.bindings(id);
        if (!fields) continue;
        const categories =
          mode === 'mine' ? ['doing'] : mode === 'waiting' ? ['review', 'todo'] : ['todo'];
        const options =
          fields.status.options
            ?.filter(o => o.category && categories.includes(o.category))
            .map(o => o.id) ?? [];
        if (!options.length) continue;
        let viewWhere;
        if (viewId) {
          const layout = readLayout(db, id),
            view = layout.views.find(v => v.id === viewId);
          if (!view || view.invalidReferences?.some(r => r.usage === 'filter'))
            throw new TaskFailure('view_unavailable', '视图不存在或有失效筛选，请先核对视图。');
          viewWhere = compileRecordQuery(layout, id, [], view.filter).where;
        }
        const query = {
          containerId: id,
          sort: { kind: 'manual' },
          where: viewWhere ?? {
            kind: 'all',
            terms: [{ kind: 'any_of', fieldId: fields.status.columnId, optionIds: options }],
          },
        } as const;
        let after: SemanticRecordCursor | null = null;
        do {
          const page = records.readWindow({
            query,
            fieldIds: Object.values(fields.roles).map(c => c.columnId),
            limit: 200,
            start: after ? { kind: 'after', cursor: after } : undefined,
          });
          if (page.kind !== 'page')
            throw new TaskFailure('invalid_task_query', '读取任务窗口失败。');
          const ids = page.rows.map(row => row.id);
          const reviews = latestPageReviews(db, id, ids);
          const submitted = mode === 'waiting' ? submissionNotes(db, id, ids) : undefined;
          for (const row of page.rows) {
            const assigned = assignedTo(fieldValue(row, fields.roles.assignee));
            const status = categoryOf(fields, row);
            if (!status || !categories.includes(status)) continue;
            if (
              mode === 'mine' &&
              (caller.kind === 'user' || row.claimedByConversationId !== caller.conversationId)
            )
              continue;
            if ((mode === 'list' || mode === 'next') && scope.claimProblem(row, fields, caller))
              continue;
            const review = reviews.get(row.id) ?? null;
            if (!status || !categories.includes(status)) continue;
            if (
              mode === 'waiting' &&
              status !== 'review' &&
              !(review?.action === 'return' && assigned?.kind === 'user')
            )
              continue;
            const priority =
              fields.roles.priority?.options?.findIndex(
                o => o.id === fieldValue(row, fields.roles.priority)
              ) ?? -1;
            const due = fieldValue(row, fields.roles.due);
            results.push({
              assignmentRank: assigned ? 0 : 1,
              priority: priority < 0 ? Infinity : priority,
              due: typeof due === 'string' ? due : '\uffff',
              task: {
                tableId: id,
                rowId: row.id,
                version: row.revision,
                status,
                assignee: assigned,
                claimedByConversationId: row.claimedByConversationId,
                lastActivityAt: row.lastActivityAt,
                roles: Object.fromEntries(
                  Object.entries(fields.roles).map(([role, col]) => [
                    role,
                    fieldValue(row, col) ?? null,
                  ])
                ),
                lastReview: review,
                ...(status === 'review' ? { submissionNote: submitted?.get(row.id) ?? null } : {}),
              },
            });
          }
          after = page.hasNext ? page.last : null;
        } while (after);
      }
      // 默认优先级顺序来自单选列；空优先级或空日期排在有值的任务之后。
      const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
      results.sort(
        (a, b) =>
          a.assignmentRank - b.assignmentRank ||
          a.priority - b.priority ||
          compare(a.due, b.due) ||
          compare(a.task.rowId, b.task.rowId)
      );
      return mode === 'next' ? (results[0]?.task ?? null) : results.map(item => item.task);
    })
    .deferred();
}
