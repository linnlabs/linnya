import type { SemanticRecordCellWrite } from '@plugin/backend/semanticRecords';
import type { BaseLayout } from '../../baseDocument/layout';

/**
 * 前置任务指向自己时，它永远等不到自己完成，任何对话都领不了，所以写入时就拒绝。
 * 其他关系列没有这层含义，不拦：用户可能用它记“归并到哪条”，指向自身是有效的值。
 */
export function selfPrerequisiteProblem(
  layout: BaseLayout,
  rowId: string,
  cells: Readonly<Record<string, SemanticRecordCellWrite>>
) {
  const column = layout.columns.find(col => col.taskRole === 'prerequisites');
  if (!column) return;
  const value = cells[column.columnId]?.value;
  if (typeof value !== 'object' || value === null) return;
  if (!('kind' in value) || value.kind !== 'relation') return;
  if (!value.targets.some(target => target.kind === 'record' && target.id === rowId)) return;
  return {
    code: 'self_prerequisite',
    fieldId: column.columnId,
    message: '任务不能把自己设为前置任务，请从该列中移除此任务。',
  };
}
