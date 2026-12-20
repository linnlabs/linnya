import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type {
  SemanticRecord,
  SemanticRecordCellWrite,
  SemanticRecordPort,
} from '@plugin/backend/semanticRecords';
import type { BaseClaimEndOptions } from '../../../shared/definitions/tasks';
import { claimEndSummary } from '../../../shared/features/tasks/claimEndNotice';
import { statusEditNote } from './functions/reviewNotes';
import { saveReview } from './reviews';
import type { BaseLayout } from '../baseDocument/layout';
import { taskBindings } from './functions/resolveTaskBindings';
import { categoryOf } from './functions/taskRules';

/** 人可以直接改状态；离开进行中时必须同时结束领取，否则下一位执行者永远领不到。 */
export function statusEditProblem(
  layout: BaseLayout,
  row: SemanticRecord,
  values: Readonly<Record<string, unknown>>
) {
  if (!row.claimedByConversationId) return;
  const bindings = taskBindings(layout);
  if (!bindings || categoryOf(bindings, row) !== 'doing') return;
  const id = bindings.status.columnId;
  if (
    Object.prototype.hasOwnProperty.call(values, id) &&
    !bindings.status.options?.some(o => o.category === 'doing' && o.id === values[id])
  )
    return { fieldId: id, message: '对话正在执行此任务，请在任务状态单元格中确认状态更改。' };
}

/**
 * 人改状态并结束领取：经宿主一次性授权改值、结束领取、登记给原对话的通知，同一事务记下原因。
 * 状态格编辑、批量写格和看板拖到别的泳道都走这里，原因文案和审核记录因此一致；调用方负责外层事务。
 */
export function endClaimByStatusEdit(
  db: PluginSqliteDatabasePort,
  records: SemanticRecordPort,
  event: unknown,
  edit: {
    readonly containerId: string;
    readonly rowId: string;
    readonly title: string | undefined;
    readonly expectedRevision: number;
    readonly cells: Readonly<Record<string, SemanticRecordCellWrite>>;
    /** 新状态名；清空状态时为 undefined。 */
    readonly label: string | undefined;
  },
  claimEnd: BaseClaimEndOptions | undefined
) {
  const revoked = records.revokeClaim(event, {
    id: edit.rowId,
    expectedRevision: edit.expectedRevision,
    cells: edit.cells,
    ...claimEnd,
    summary: claimEndSummary(edit.title, edit.label === undefined
      ? { kind: 'cleared' }
      : { kind: 'status', label: edit.label }),
  });
  if (revoked.kind === 'written')
    saveReview(
      db,
      edit.containerId,
      edit.rowId,
      revoked.receipt.revision,
      'reclaim',
      statusEditNote(edit.label),
      crypto.randomUUID(),
      { authorLabel: null, authorConversationId: null }
    );
  return revoked;
}
