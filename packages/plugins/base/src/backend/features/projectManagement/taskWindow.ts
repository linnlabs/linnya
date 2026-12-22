import { listProjectAgents } from '@plugin/backend/projectReadRuntime';
import type {
  SemanticRecord,
  SemanticRecordPort,
  SemanticRecordQuery,
  SemanticRecordPage,
} from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceService } from '@plugin/backend/workspaceRuntime';
import type {
  ManagementFilter,
  ManagementWindow,
  ManagementPage,
} from '../../../shared/features/projectManagement/messages';
import { readAt } from '../rowWindow/readAt';
import { recordTitle, untitledRecordName } from '../rowWindow/relationTitles';
import type { TaskBindings } from '../tasks/functions/resolveTaskBindings';
import {
  waitingForUser,
  assignedTo,
  categoryOf,
  fieldValue,
  strandedKind,
} from '../tasks/functions/taskRules';
import { taskScope } from '../tasks/query';
import { submissionNotes } from '../tasks/handoffs';
import { latestPageReviews, latestReturnedRowIds } from '../tasks/reviews';
import { createHandlerNames } from '../tasks/holder';
import { creatorLabel } from './creator';

type TaskWithActor = Omit<ManagementPage['tasks'][number], 'assignee'> & {
  assignee: ReturnType<typeof assignedTo>;
};

function resolveAssignees(
  project: string,
  rows: readonly TaskWithActor[]
): ManagementPage['tasks'] {
  // 一窗只查一次当前项目目录；已停用的执行者没有可见名字，不能把内部身份当姓名展示。
  const agents = new Map(
    rows.some(row => row.assignee?.kind === 'agent')
      ? listProjectAgents(project).map(agent => [agent.id, agent.displayName] as const)
      : []
  );
  return rows.map(row => {
    const actor = row.assignee;
    if (!actor) return { ...row, assignee: null };
    if (actor.kind === 'agent')
      return {
        ...row,
        assignee: agents.get(actor.id) ?? { label: 'base.management.unknownAssignee' },
      };
    return {
      ...row,
      assignee: { label: actor.kind === 'user' ? 'base.creator.user' : 'base.creator.external' },
    };
  });
}

function tableTasks(
  db: PluginSqliteDatabasePort,
  records: SemanticRecordPort,
  id: string,
  name: string,
  fields: TaskBindings
) {
  const title = fields.titleId;
  const fieldIds = [
    ...new Set(
      [
        title,
        fields.status.columnId,
        fields.roles.assignee?.columnId,
        fields.roles.due?.columnId,
      ].filter((f): f is string => !!f)
    ),
  ];
  function queryFor(categories: readonly string[]): SemanticRecordQuery | null {
    const base = { containerId: id, sort: { kind: 'manual' } } as const;
    if (!categories.length) return base;
    const optionIds = fields.status.options
      ?.filter(o => o.category && categories.includes(o.category))
      .map(o => o.id);
    return optionIds?.length
      ? { ...base, where: [{ kind: 'any_of', fieldId: fields.status.columnId, optionIds }] }
      : null;
  }
  /** 状态不属于任何类别的行：选项没有类别，或状态留空。 */
  function uncategorized(): SemanticRecordQuery {
    const optionIds = fields.status.options?.filter(o => o.category).map(o => o.id) ?? [];
    return {
      containerId: id,
      sort: { kind: 'manual' },
      where: [{ kind: 'none_of', fieldId: fields.status.columnId, optionIds }],
    };
  }
  function project(rows: readonly SemanticRecord[]) {
    const ids = rows.map(r => r.id),
      reviews = latestPageReviews(db, id, ids),
      notes = submissionNotes(db, id, ids);
    return rows.map(row => {
      const category = categoryOf(fields, row) ?? '',
        actor = assignedTo(fieldValue(row, fields.roles.assignee)),
        due = fieldValue(row, fields.roles.due),
        review = reviews.get(row.id);
      const waiting = waitingForUser(category, actor, review?.action, !!row.claimedByConversationId);
      return {
        tableId: id,
        table: name,
        rowId: row.id,
        title: recordTitle(row, title) ?? untitledRecordName,
        status:
          fields.status.options?.find(o => o.id === row.values[fields.status.columnId])?.name ?? '',
        category,
        waiting,
        note: waiting
          ? ((category === 'review' ? notes.get(row.id)?.note : undefined) ?? review?.note ?? '')
          : '',
        assignee: actor,
        due: typeof due === 'string' ? due : null,
        // 同步外部状态不会自动产生领取或交付。这里与写入回执使用同一判断。
        stranded: strandedKind(category, !!row.claimedByConversationId, notes.has(row.id), actor),
      };
    });
  }
  return (filter: ManagementFilter, start: number, limit: number) => {
    const rows: TaskWithActor[] = [];
    // 退回给人的待办取决于插件活动。只有这类表的待处理窗口需要在记录筛选后核对活动。
    const todo = filter === 'waiting' && fields.roles.assignee ? queryFor(['todo']) : null;
    const assignee = fields.roles.assignee;
    const checkReturns = todo && assignee && (() => {
      const ids = latestReturnedRowIds(db, id);
      if (!ids.length) return false;
      const visible = records.orderRowIds(todo, ids);
      return records.readRows(id, visible, [assignee.columnId])
        .some(row => assignedTo(fieldValue(row, assignee))?.kind === 'user');
    })();
    const query = filter === 'other' ? uncategorized() : queryFor(
      filter === 'all'
        ? []
        : filter === 'waiting'
          ? checkReturns
            ? ['todo', 'review', 'doing']
            : ['review', 'doing']
          : [filter]
    );
    if (!query) return { total: 0, rows };
    // 进行中的行要看有没有对话领取，记录查询筛不出领取者，所以待处理窗口逐页核对。
    if (filter === 'waiting') {
      const eligibilityFields = [
        fields.status.columnId,
        ...(fields.roles.assignee ? [fields.roles.assignee.columnId] : []),
      ];
      let total = 0,
        after: SemanticRecordPage['last'] = null;
      do {
        const page = records.readWindow({
          query,
          fieldIds: rows.length < limit ? fieldIds : eligibilityFields,
          limit: 200,
          start: after ? { kind: 'after', cursor: after } : undefined,
        });
        if (page.kind !== 'page') throw new Error('读取待处理任务窗口失败。');
        const reviews = latestPageReviews(
          db,
          id,
          page.rows.map(row => row.id)
        );
        const selected = page.rows.filter(row =>
          waitingForUser(
            categoryOf(fields, row),
            assignedTo(fieldValue(row, fields.roles.assignee)),
            reviews.get(row.id)?.action,
            !!row.claimedByConversationId
          )
        );
        const offset = Math.max(0, start - total);
        const visible = selected.slice(offset, offset + limit - rows.length);
        if (visible.length) rows.push(...project(visible));
        total += selected.length;
        after = page.hasNext ? page.last : null;
      } while (after);
      return { total, rows };
    }
    const total = records.count(query).total;
    for (let index = start; index < total && rows.length < limit; ) {
      const page = readAt(
        records,
        query,
        index,
        Math.min(500, limit - rows.length, total - index),
        fieldIds
      );
      if (page?.kind !== 'page' || !page.rows.length) throw new Error('项目任务计数与窗口不一致。');
      rows.push(...project(page.rows));
      index += page.rows.length;
    }
    return { total, rows };
  };
}

export function readManagementWindow(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort,
  filter: ManagementFilter,
  start: number,
  limit: number
): ManagementWindow {
  return db
    .transaction(() => {
      const scope = taskScope(db, project, records),
        workspace = createWorkspaceService(db);
      let total = 0;
      const rows: TaskWithActor[] = [];
      // 跨表按稳定身份拼接，表内保持手动行序。对不相交的表只取计数。
      for (const id of [...scope.tables].sort()) {
        const fields = scope.bindings(id);
        if (!fields) continue;
        const node = workspace.getNode(id);
        if (!node) continue;
        const page = tableTasks(
          db,
          records,
          id,
          node.name,
          fields
        )(filter, Math.max(0, start - total), limit - rows.length);
        total += page.total;
        for (const row of page.rows) rows.push(row);
      }
      return { start: Math.min(start, total), rows: resolveAssignees(project, rows), total };
    })
    .deferred();
}
export function readManagementTables(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort
): ManagementPage['tables'] {
  return db
    .transaction(() => {
      const scope = taskScope(db, project, records),
        workspace = createWorkspaceService(db),
        names = createHandlerNames(db, project);
      const lastWritten = records.readLastWrittenAt([...scope.tables]);
      return [...scope.tables].sort().flatMap(id => {
        const node = workspace.getNode(id);
        if (!node) return [];
        const fields = scope.bindings(id),
          read = fields && tableTasks(db, records, id, node.name, fields);
        return [
          {
            id,
            name: node.name,
            total: records.count({ containerId: id }).total,
            done: read ? read('done', 0, 0).total : null,
            doing: read ? read('doing', 0, 0).total : null,
            waiting: read ? read('waiting', 0, 0).total : null,
            updated: lastWritten[id] ?? null,
            creator: creatorLabel(db, id, names.agentName),
          },
        ];
      });
    })
    .deferred();
}
