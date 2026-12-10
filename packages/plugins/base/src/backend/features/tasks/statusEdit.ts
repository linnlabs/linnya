import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticRecord } from '@plugin/backend/semanticRecords';
import type { BaseLayout } from '../baseDocument/layout';
import { taskBindings } from './bindings';
import { categoryOf } from './functions/taskRules';

/** 人可以直接改状态；离开进行中时必须同时结束领取，否则下一位执行者永远领不到。 */
export function statusEditProblem(
  db: PluginSqliteDatabasePort,
  project: string,
  layout: BaseLayout,
  row: SemanticRecord,
  values: Readonly<Record<string, unknown>>
) {
  if (!row.claimedByConversationId) return;
  const bindings = taskBindings(db, project, row.containerId, layout);
  if (!bindings || categoryOf(bindings, row) !== 'doing') return;
  const id = bindings.status.columnId;
  if (
    Object.prototype.hasOwnProperty.call(values, id) &&
    !bindings.status.options?.some(o => o.category === 'doing' && o.id === values[id])
  )
    return { fieldId: id, message: '对话正在做这条任务，请在状态格中确认改状态。' };
}
