import type { SemanticRecordPort, SemanticRecordQuery } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseStrandedTasks } from '../../../shared/definitions/columnOperations';
import { scanRecordPages } from '../rowWindow/scanRecords';
import type { TaskBindings } from './functions/resolveTaskBindings';
import { submissionNotes } from './handoffs';
import { strandedKind } from './functions/taskRules';

/**
 * 任务规则只在写入那一刻检查，先解绑角色、导入历史台账再绑回，就会留下任务命令走不出来的行
 * （判断见 strandedKind）。改绑时这里只统计并提示，不改数据：怎么处理这些行由人决定，
 * 项目管理页按行标出它们。
 */
export function countStrandedTasks(
  db: PluginSqliteDatabasePort,
  records: SemanticRecordPort,
  table: string,
  bindings: TaskBindings
): BaseStrandedTasks | null {
  function rows(category: 'doing' | 'review') {
    const optionIds =
      bindings.status.options?.filter(o => o.category === category).map(o => o.id) ?? [];
    if (!optionIds.length) return [];
    const query: SemanticRecordQuery = {
      containerId: table,
      sort: { kind: 'manual' },
      where: [{ kind: 'any_of', fieldId: bindings.status.columnId, optionIds }],
    };
    return [...scanRecordPages(records, query, [])].flatMap(page => page.rows);
  }
  const doing = rows('doing').filter(
    row => strandedKind('doing', !!row.claimedByConversationId, false) === 'unclaimed'
  ).length;
  const reviewRows = rows('review');
  const delivered = submissionNotes(
    db,
    table,
    reviewRows.map(row => row.id)
  );
  const review = reviewRows.filter(
    row => strandedKind('review', false, delivered.has(row.id)) === 'undelivered'
  ).length;
  if (!doing && !review) return null;
  return {
    doing,
    review,
    message:
      `有 ${doing} 行在进行中却没有领取者，${review} 行在待审核却没有交付记录。` +
      '任务命令领不到也交付不了这些行；请在界面把它们改到合适的状态。',
  };
}
