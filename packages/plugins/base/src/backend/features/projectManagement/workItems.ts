import type {
  ProjectWorkItemContribution,
  ProjectWorkItemCounts,
  ProjectWorkItemNeed,
  ProjectWorkItemPeriod,
  ProjectWorkItems,
} from '@plugin/backend/pluginContribution';
import type { SemanticRecord, SemanticRecordCursor, SemanticRecordPort } from '@plugin/backend/semanticRecords';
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
import { latestSubmissions } from '../tasks/handoffs';
import { taskScope } from '../tasks/query';
import { latestPageReviews } from '../tasks/reviews';
import { projectDeliverables } from './workItemDeliverables';
import { readHandledWorkItems } from './handledWorkItems';
import { reviewWorkItem } from './reviewWorkItem';

const causeOf = { review: 'review', todo: 'returned', doing: 'unclaimed' } as const;

type Candidate = { row: SemanticRecord; category: keyof typeof causeOf };
type Counts = { -readonly [Key in keyof ProjectWorkItemCounts]: number };

/** 等待起点取交付、退回或最后一次执行活动的时间。手工改格没有活动，才需要读取最后改值时间。 */
function readNeeds(
  db: PluginSqliteDatabasePort, projectId: string, records: SemanticRecordPort,
  table: string, fields: TaskBindings, candidates: readonly Candidate[]
): ProjectWorkItemNeed[] {
  const reviews = latestPageReviews(db, table, candidates.map(({ row }) => row.id));
  const waiting = candidates.filter(({ row, category }) => waitingForUser(
    category, assignedTo(fieldValue(row, fields.roles.assignee)),
    reviews.get(row.id)?.action, !!row.claimedByConversationId
  ));
  const submissions = latestSubmissions(db, table,
    waiting.flatMap(({ row, category }) => category === 'review' ? [row.id] : []));
  const items = waiting.map(({ row, category }) => {
    const review = reviews.get(row.id);
    const submission = submissions.get(row.id);
    const started = { review: submission?.at, todo: review?.at, doing: row.lastActivityAt }[category];
    return { row, category, review, submission, started };
  });
  const missing = items.flatMap(({ row, started }) => started == null ? [row.id] : []);
  const changed = missing.length ? records.readValuesChangedAt(missing) : null;
  return items.map(({ row, category, review, submission, started }) => ({
    recordId: row.id, documentId: table, revision: row.revision,
    title: recordTitle(row, fields.titleId) ?? null,
    cause: causeOf[category], note: submission?.note || review?.note || null,
    since: started ?? changed?.get(row.id) ?? 0,
    deliverables: submission ? projectDeliverables(db, projectId, records, submission.outputs) : [],
  }));
}

/** today 已经是宿主当地的日历日。用 UTC 做纯日历加法，跨月和夏令时都不改变三天的范围。 */
function thirdDay(today: string) {
  const last = new Date(today);
  last.setUTCDate(last.getUTCDate() + 2);
  return last.toISOString().slice(0, 10);
}

function readTable(
  db: PluginSqliteDatabasePort, projectId: string, records: SemanticRecordPort, table: string,
  fields: TaskBindings, period: ProjectWorkItemPeriod, counts: Counts
) {
  const triage = unclaimableOptionIds(fields.status);
  const fieldIds = [...new Set([
    fields.titleId, fields.status.columnId, fields.roles.assignee?.columnId, fields.roles.due?.columnId,
  ].filter((id): id is string => !!id))];
  const lastDay = thirdDay(period.today);
  const done: string[] = [];
  const needs: ProjectWorkItemNeed[] = [];
  let overdueCount = 0, dueSoonCount = 0, completedCount = 0;
  let after: SemanticRecordCursor | null = null;
  // 截止日期也可能出现在未分类的行。按活动行扫一遍，同时累计状态、到期和待处理，避免再跑一次分组。
  do {
    const page = records.readWindow({
      query: { containerId: table, sort: { kind: 'manual' } }, fieldIds, limit: 200,
      start: after ? { kind: 'after', cursor: after } : undefined,
    });
    if (page.kind !== 'page') throw new Error('读取任务窗口失败。');
    const candidates: Candidate[] = [];
    for (const row of page.rows) {
      const category = categoryOf(fields, row);
      if (category === 'canceled') continue;
      const option = row.values[fields.status.columnId];
      if (typeof option === 'string' && triage.has(option)) counts.triage++;
      else counts[category ?? 'uncategorized']++;
      if (category === 'done') {
        done.push(row.id);
        continue;
      }
      const due = fieldValue(row, fields.roles.due);
      if (typeof due === 'string') {
        if (due < period.today) overdueCount++;
        else if (due <= lastDay) dueSoonCount++;
      }
      if (category === 'review' || category === 'todo' || category === 'doing') candidates.push({ row, category });
    }
    if (candidates.length) needs.push(...readNeeds(db, projectId, records, table, fields, candidates));
    after = page.hasNext ? page.last : null;
  } while (after);
  // 只查当前完成的行，整张表一次。写别的列、原值重发都不能刷新完成时刻。
  if (done.length) {
    for (const at of records.readValuesChangedAt(done, fields.status.columnId).values()) {
      if (at >= period.completedSince) completedCount++;
    }
  }
  return { overdueCount, dueSoonCount, completedCount, needs };
}

export function readProjectWorkItems(
  db: PluginSqliteDatabasePort,
  projectId: string,
  open: OpenBaseRecords,
  period: ProjectWorkItemPeriod
): ProjectWorkItems {
  return db
    .transaction((): ProjectWorkItems => {
      const { records } = open({ db, projectId });
      const scope = taskScope(db, projectId, records);
      const counts: Counts = { triage: 0, todo: 0, doing: 0, review: 0, done: 0, uncategorized: 0 };
      const needs: ProjectWorkItemNeed[] = [];
      let sourceCount = 0, overdueCount = 0, dueSoonCount = 0, completedCount = 0;
      for (const table of scope.tables) {
        // 没有状态列的普通表不是任务来源。
        const fields = scope.bindings(table);
        if (!fields) continue;
        sourceCount += 1;
        const items = readTable(db, projectId, records, table, fields, period, counts);
        overdueCount += items.overdueCount;
        dueSoonCount += items.dueSoonCount;
        completedCount += items.completedCount;
        needs.push(...items.needs);
      }
      return sourceCount === 0
        ? { projectId, state: 'no_source' }
        : { projectId, state: 'ready', sourceCount, counts, needs, overdueCount, dueSoonCount, completedCount };
    })
    .deferred();
}

/** 给宿主跨项目汇总用；打开连接推迟到读取时，插件装配先于工作区服务就绪。 */
export function projectWorkItems(
  database: () => PluginSqliteDatabasePort,
  open: OpenBaseRecords
): ProjectWorkItemContribution {
  return {
    readHandled: (projectIds, before, limit) => readHandledWorkItems(database(), open, projectIds, before, limit),
    review: input => reviewWorkItem(database(), open, input),
    read(projectIds, period) {
      const db = database();
      return projectIds.map(projectId => readProjectWorkItems(db, projectId, open, period));
    },
  };
}
