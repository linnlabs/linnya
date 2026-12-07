import { creatorLabel } from './creator';
import type { SemanticRecordCursor, SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceService } from '@plugin/backend/workspaceRuntime';
import type { ManagementPage } from '../../../shared/features/projectManagement/messages';
import { readLayout } from '../baseDocument/content';
import { titleField, recordTitle } from '../rowWindow/relationTitles';
import { assignedTo, categoryOf, fieldValue } from '../tasks/functions/taskRules';
import { queryTasks, taskScope } from '../tasks/query';

export function waitingTasks(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort
) {
  const result = queryTasks(db, project, records, 'waiting', { kind: 'user' });
  if (!Array.isArray(result)) throw new Error('等我处理查询未返回任务列表。');
  return result;
}
export function projectManagement(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort
): ManagementPage {
  return db
    .transaction(() => {
      const scope = taskScope(db, project, records),
        workspace = createWorkspaceService(db);
      const waiting = new Map(waitingTasks(db, project, records).map(task => [task.rowId, task]));
      const tasks: ManagementPage['tasks'] = [],
        tables: ManagementPage['tables'] = [];
      for (const id of scope.tables) {
        const node = workspace.getNode(id);
        if (!node) continue;
        const query = { containerId: id, sort: { kind: 'manual' } } as const;
        const total = records.count(query).total,
          bindings = scope.bindings(id);
        let done = 0,
          doing = 0,
          pending = 0;
        if (bindings) {
          const title = titleField(readLayout(db, id).columns);
          const fields = [
            bindings.status.columnId,
            bindings.roles.assignee?.columnId,
            bindings.roles.due?.columnId,
            title,
          ].filter((field): field is string => !!field);
          let after: SemanticRecordCursor | null = null;
          do {
            const page = records.readWindow({
              query,
              fieldIds: [...new Set(fields)],
              limit: 200,
              start: after ? { kind: 'after', cursor: after } : undefined,
            });
            if (page.kind !== 'page') throw new Error('读取项目任务失败。');
            for (const row of page.rows) {
              const category = categoryOf(bindings, row) ?? '',
                status =
                  bindings.status.options?.find(o => o.id === row.values[bindings.status.columnId])
                    ?.name ?? '';
              const item = waiting.get(row.id),
                actor = assignedTo(fieldValue(row, bindings.roles.assignee)),
                due = fieldValue(row, bindings.roles.due);
              if (category === 'done') done++;
              if (category === 'doing') doing++;
              if (item) pending++;
              tasks.push({
                tableId: id,
                table: node.name,
                rowId: row.id,
                title: recordTitle(row, title) ?? row.id,
                status,
                category,
                waiting: !!item,
                note: item?.submissionNote ?? item?.lastReview?.note ?? '',
                assignee: actor ? ('id' in actor ? actor.id : actor.kind) : null,
                due: typeof due === 'string' ? due : null,
              });
            }
            after = page.hasNext ? page.last : null;
          } while (after);
        }
        tables.push({
          id,
          name: node.name,
          total,
          done: bindings ? done : null,
          doing: bindings ? doing : null,
          waiting: bindings ? pending : null,
          updated: node.updated_at ?? null,
          creator: creatorLabel(db, id),
        });
      }
      return { tasks, tables };
    })
    .deferred();
}
