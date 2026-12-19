import { z } from 'zod';
import type {
  ProjectWorkItemContribution,
  ProjectWorkItemCounts,
  ProjectWorkItemNeed,
  ProjectWorkItems,
} from '@plugin/backend/pluginContribution';
import type { SemanticRecordCursor, SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { OpenBaseRecords } from '../../adapters/baseHost';
import { unclaimableOptionIds } from '../../../shared/features/agentAccess/columnAccess';
import { recordTitle } from '../rowWindow/relationTitles';
import type { TaskBindings } from '../tasks/functions/resolveTaskBindings';
import {
  assignedTo,
  categoryOf,
  fieldValue,
  waitingForUser,
} from '../tasks/functions/taskRules';
import { submissionNotes } from '../tasks/handoffs';
import { taskScope } from '../tasks/query';
import { latestPageReviews } from '../tasks/reviews';

const causeOf = { review: 'review', todo: 'returned', doing: 'unclaimed' } as const;

const handoverTimes = z.object({
  rowId: z.string(),
  submittedAt: z.number().nullable(),
  reviewedAt: z.number().nullable(),
});

/** 最近一次交付与审核的时间。早期的活动没记时间，为 null。 */
function readHandoverTimes(db: PluginSqliteDatabasePort, table: string, ids: readonly string[]) {
  const rows = db
    .prepare(
      `SELECT page.value AS rowId,
        (SELECT created_at FROM base_task_handoffs WHERE table_id=? AND row_id=page.value AND action='submit'
          ORDER BY version DESC LIMIT 1) AS submittedAt,
        (SELECT created_at FROM base_task_reviews WHERE table_id=? AND row_id=page.value
          ORDER BY version DESC LIMIT 1) AS reviewedAt
      FROM json_each(?) page`
    )
    .all(table, table, JSON.stringify(ids))
    .map(row => handoverTimes.parse(row));
  return new Map(rows.map(row => [row.rowId, row]));
}

/**
 * 一张任务表里等用户处理的行，判断与项目管理页的“待处理”相同（`waitingForUser`）。
 * 等待起点取交付、退回或最后一次执行活动的时间；直接改格得来的状态没有这些活动，取这一行最后改值的时间。
 */
function readNeeds(
  db: PluginSqliteDatabasePort,
  records: SemanticRecordPort,
  table: string,
  fields: TaskBindings
): ProjectWorkItemNeed[] {
  const optionIds = (fields.status.options ?? [])
    .filter(option => option.category && Object.hasOwn(causeOf, option.category))
    .map(option => option.id);
  if (!optionIds.length) return [];
  const needs: ProjectWorkItemNeed[] = [];
  let after: SemanticRecordCursor | null = null;
  do {
    const page = records.readWindow({
      query: {
        containerId: table,
        sort: { kind: 'manual' },
        where: [{ kind: 'any_of', fieldId: fields.status.columnId, optionIds }],
      },
      fieldIds: [
        ...new Set(
          [fields.titleId, fields.status.columnId, fields.roles.assignee?.columnId].filter(
            (id): id is string => !!id
          )
        ),
      ],
      limit: 200,
      start: after ? { kind: 'after', cursor: after } : undefined,
    });
    if (page.kind !== 'page') throw new Error('读取待处理任务失败。');
    const ids = page.rows.map(row => row.id);
    const reviews = latestPageReviews(db, table, ids);
    const waiting = page.rows.filter(row =>
      waitingForUser(
        categoryOf(fields, row),
        assignedTo(fieldValue(row, fields.roles.assignee)),
        reviews.get(row.id)?.action,
        !!row.claimedByConversationId
      )
    );
    const waitingIds = waiting.map(row => row.id);
    const notes = submissionNotes(db, table, waitingIds);
    const times = readHandoverTimes(db, table, waitingIds);
    const changed = records.readValuesChangedAt(waitingIds);
    for (const row of waiting) {
      const category = categoryOf(fields, row);
      if (category !== 'review' && category !== 'todo' && category !== 'doing') continue;
      const time = times.get(row.id);
      const started = {
        review: time?.submittedAt,
        todo: time?.reviewedAt,
        doing: row.lastActivityAt,
      }[category];
      needs.push({
        recordId: row.id,
        documentId: table,
        title: recordTitle(row, fields.titleId) ?? null,
        cause: causeOf[category],
        note:
          (category === 'review' ? notes.get(row.id)?.note : undefined) ||
          reviews.get(row.id)?.note ||
          null,
        since: started ?? changed.get(row.id) ?? 0,
      });
    }
    after = page.hasNext ? page.last : null;
  } while (after);
  return needs;
}

type Counts = { -readonly [Key in keyof ProjectWorkItemCounts]: number };

function addCounts(
  counts: Counts,
  records: SemanticRecordPort,
  table: string,
  fields: TaskBindings
) {
  const triage = unclaimableOptionIds(fields.status);
  const categories = new Map(fields.status.options?.map(option => [option.id, option.category]));
  for (const { key, count } of records.groups({ containerId: table }, fields.status.columnId)
    .groups) {
    const category = typeof key === 'string' ? categories.get(key) : undefined;
    // 已取消的不再是工作，不计入任何一项。
    if (category === 'canceled') continue;
    if (typeof key === 'string' && triage.has(key)) counts.triage += count;
    else counts[category ?? 'uncategorized'] += count;
  }
}

export function readProjectWorkItems(
  db: PluginSqliteDatabasePort,
  projectId: string,
  open: OpenBaseRecords
): ProjectWorkItems {
  return db
    .transaction((): ProjectWorkItems => {
      const { records } = open({ db, projectId });
      const scope = taskScope(db, projectId, records);
      const counts: Counts = { triage: 0, todo: 0, doing: 0, review: 0, done: 0, uncategorized: 0 };
      const needs: ProjectWorkItemNeed[] = [];
      let sourceCount = 0;
      for (const table of scope.tables) {
        // 没有状态列的普通表不是任务来源。
        const fields = scope.bindings(table);
        if (!fields) continue;
        sourceCount += 1;
        addCounts(counts, records, table, fields);
        needs.push(...readNeeds(db, records, table, fields));
      }
      return sourceCount === 0
        ? { projectId, state: 'no_source' }
        : { projectId, state: 'ready', sourceCount, counts, needs };
    })
    .deferred();
}

/** 给宿主跨项目汇总用；打开连接推迟到读取时，插件装配先于工作区服务就绪。 */
export function projectWorkItems(
  database: () => PluginSqliteDatabasePort,
  open: OpenBaseRecords
): ProjectWorkItemContribution {
  return {
    read(projectIds) {
      const db = database();
      return projectIds.map(projectId => readProjectWorkItems(db, projectId, open));
    },
  };
}
