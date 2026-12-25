import { atQueryTime } from '../../../shared/features/rowWindow/filter';
import { describeClaim } from './holder';
import { presentNote } from './noteAuthor';
import { submissionNotes } from './handoffs';
import { compileRecordQuery } from '../recordQuery';
import type {
  SemanticRecord,
  SemanticRecordCursor,
  SemanticRecordPort,
  SemanticRecordRelationTarget,
  SemanticRecordValue,
} from '@plugin/backend/semanticRecords';
import { relationStateText } from '../rowWindow/presentation';
import { recordTitle, relationTitles } from '../rowWindow/relationTitles';
import { listWorkspaceDocumentIds } from '@plugin/backend/workspaceDocumentProjection';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { readLayout } from '../baseDocument/content';
import { findSourceLockedColumns, sourceColumnLockFailure } from '../ingest/locks';
import { taskBindings } from './functions/resolveTaskBindings';
import { TaskFailure, type TaskBindings } from './functions/resolveTaskBindings';
import {
  waitingForUser,
  candidateProblem,
  assignedTo,
  categoryOf,
  fieldValue,
  type TaskCaller,
} from './functions/taskRules';
import { latestPageReviews } from './reviews';
import { describeNoCandidate } from './functions/noCandidate';
import { clipAgentText } from '../../shared/clipAgentText';

export function taskScope(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort
) {
  const tables = new Set(listWorkspaceDocumentIds(db, { projectId: project, nodeType: 'base' }));
  const cache = new Map<string, TaskBindings | null>();
  function bindings(table: string) {
    if (!tables.has(table)) return null;
    if (!cache.has(table)) cache.set(table, taskBindings(readLayout(db, table)));
    return cache.get(table) ?? null;
  }
  function requireBindings(table: string) {
    const result = bindings(table);
    if (!result)
      throw new TaskFailure(
        'not_task_table',
        '本表尚无“任务状态”列。添加该列后，Agent 才能领取任务。'
      );
    return result;
  }
  const statusLocks = new Map<string, TaskFailure | null>();
  /** 任务动作都会改写状态列。状态由自动录入维护时，与直接改格一样拒绝，不能从领取、交付或审核绕过列锁。 */
  function statusLockProblem(table: string, { status }: TaskBindings) {
    let problem = statusLocks.get(table);
    if (problem === undefined) {
      const lock = findSourceLockedColumns(db, table).get(status.columnId);
      const failure = lock && sourceColumnLockFailure(status, lock);
      problem = failure ? new TaskFailure(failure.code, failure.message, failure.fieldId) : null;
      statusLocks.set(table, problem);
    }
    return problem;
  }
  const title = relationTitles(db, records);
  function describeBlocker(edge: SemanticRecordRelationTarget) {
    const label = `「${title(edge)}」（${edge.target.id}）`;
    if (edge.state !== 'active') return label + relationStateText[edge.state];
    const prerequisite = edge.target.kind === 'record' ? records.read(edge.target.id) : null;
    const target = prerequisite && bindings(prerequisite.containerId);
    if (!prerequisite || !target) return `${label}不是任务行`;
    const status = target.status.options?.find(
      o => o.id === prerequisite.values[target.status.columnId]
    );
    return `${label}当前${status ? `「${status.name}」` : '未设状态'}`;
  }
  function claimProblem(row: SemanticRecord, fields: TaskBindings, caller: TaskCaller) {
    const problem =
      statusLockProblem(row.containerId, fields) ??
      candidateProblem(fields, row, caller, owner =>
        describeClaim(db, project, row, owner, caller).message
      );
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
    // 回执带上前置的标题和当前状态，Agent 不用再逐条读行才知道卡在哪；行 ID 留着供后续命令使用。
    if (blockers.length)
      return new TaskFailure(
        'prerequisites_incomplete',
        `以下前置任务未完成或不可用：${blockers.map(describeBlocker).join('、')}。`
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
            `产出「${title(edge)}」（${edge.target.id}）正由任务「${title({ target: { kind: 'record', id: other.id }, state: 'active' })}」（${other.id}）使用。`
          );
      }
    }
    return null;
  }
  return { tables, bindings, requireBindings, statusLockProblem, claimProblem };
}
export type TaskListing = 'list' | 'next' | 'mine' | 'waiting';
/**
 * 任务列表里的说明只给开头，够判断是哪件事；全文用 read row 读（领取回执里的长格也是这样）。
 * 一张表几十条任务、每条几千字说明时，整份列表会撑满 Agent 的上下文。
 */
const listedInstructionsLimit = 300;
/** 标题一般很短；偶有把整段说明写进标题列的表，列表里同样只给开头。 */
const listedTitleLimit = 200;
function clipTitle(title: string | undefined, hint: string) {
  return title === undefined ? null : clipAgentText(title, listedTitleLimit, hint);
}
function listedRoleValue(role: string, value: SemanticRecordValue | null, hint: string) {
  return role === 'instructions' && typeof value === 'string'
    ? clipAgentText(value, listedInstructionsLimit, hint)
    : value;
}
function optionName(
  col: TaskBindings['status'] | undefined,
  value: SemanticRecordValue | undefined
) {
  return col?.options?.find(o => o.id === value)?.name ?? null;
}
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
      const audience = caller.kind === 'user' ? 'ui' : 'cli';
      // 只在 next 用：记下待办为什么被挡、扫过哪些任务表，没有候选时据此说明原因。
      const blocked = new Map<string, { count: number; example: string }>();
      const scanned: { id: string; fields: TaskBindings }[] = [];
      const tables = table ? [table] : scope.tables;
      for (const id of tables) {
        const fields = table ? scope.requireBindings(id) : scope.bindings(id);
        if (!fields) continue;
        scanned.push({ id, fields });
        const categories =
          mode === 'mine' ? ['doing'] : mode === 'waiting' ? ['review', 'todo', 'doing'] : ['todo'];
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
            throw new TaskFailure(
              'view_unavailable',
              '视图不存在或筛选条件已失效，请核对视图设置。'
            );
          viewWhere = compileRecordQuery(layout, id, [], atQueryTime(view.filter)).where;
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
            fieldIds: [
              ...new Set([
                ...Object.values(fields.roles).map(c => c.columnId),
                ...(fields.titleId ? [fields.titleId] : []),
              ]),
            ],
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
            if (mode === 'list' || mode === 'next') {
              const problem = scope.claimProblem(row, fields, caller);
              if (problem) {
                const seen = blocked.get(problem.code);
                blocked.set(problem.code, {
                  count: (seen?.count ?? 0) + 1,
                  example: seen?.example ?? problem.message,
                });
                continue;
              }
            }
            const review = reviews.get(row.id) ?? null;
            const submission = submitted?.get(row.id);
            if (
              mode === 'waiting' &&
              !waitingForUser(status, assigned, review?.action, !!row.claimedByConversationId)
            )
              continue;
            const priority =
              fields.roles.priority?.options?.findIndex(
                o => o.id === fieldValue(row, fields.roles.priority)
              ) ?? -1;
            const due = fieldValue(row, fields.roles.due);
            const hint =
              mode === 'next' ? ` 查看全文请使用 linnya-base read row ${id} ${row.id}` : '';
            results.push({
              assignmentRank: assigned ? 0 : 1,
              priority: priority < 0 ? Infinity : priority,
              due: typeof due === 'string' ? due : '\uffff',
              task: {
                tableId: id,
                rowId: row.id,
                version: row.revision,
                // 标题和选项名让 Agent 不用再读行就知道是哪件事；roles 里仍是选项 ID，供后续命令使用。
                title: clipTitle(recordTitle(row, fields.titleId), hint),
                status,
                statusName: optionName(fields.status, fieldValue(row, fields.status)),
                priorityName: optionName(
                  fields.roles.priority,
                  fieldValue(row, fields.roles.priority)
                ),
                assignee: assigned,
                claimedByConversationId: row.claimedByConversationId,
                lastActivityAt: row.lastActivityAt,
                roles: Object.fromEntries(
                  Object.entries(fields.roles).map(([role, col]) => [
                    role,
                    listedRoleValue(role, fieldValue(row, col) ?? null, hint),
                  ])
                ),
                lastReview: review && presentNote(review, audience),
                ...(status === 'review'
                  ? {
                      submissionNote: submission?.note ?? null,
                      submissionNoteAuthorLabel: submission
                        ? presentNote(submission, audience).authorLabel
                        : null,
                    }
                  : {}),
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
      if (mode !== 'next') return results.map(item => item.task);
      if (results[0]) return results[0].task;
      const countIn = (category: string) =>
        scanned.reduce((total, { id, fields }) => {
          const optionIds =
            fields.status.options?.filter(o => o.category === category).map(o => o.id) ?? [];
          if (!optionIds.length) return total;
          return (
            total +
            records.count({
              containerId: id,
              where: {
                kind: 'all',
                terms: [{ kind: 'any_of', fieldId: fields.status.columnId, optionIds }],
              },
            }).total
          );
        }, 0);
      return describeNoCandidate({
        blocked,
        inProgress: countIn('doing'),
        inReview: countIn('review'),
      });
    })
    .deferred();
}
