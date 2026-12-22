import type {
  BaseColumnChangeResult,
  BaseColumnOperations,
  BaseCommandReceipt,
} from '@plugin/base/shared';
import type { TableUndoColumnChange } from '../functions/tableUndoStack';

/**
 * 重做一次改型：后端的撤回凭据用过即删，没有“撤回的撤回”，所以按原来选的目标重新预览并确认，
 * 走的是和对话框同一套核对。改型之后的格式步骤要等它先重做，否则新类型的格式会写到原来的类型上。
 * 期间内容变了也照新预览转换，与第一次改型一样可以再撤销。
 */
export async function redoColumnTypeChange(
  ops: Pick<BaseColumnOperations, 'previewType' | 'apply'>,
  containerId: string,
  step: Extract<TableUndoColumnChange, { operation: 'changeType' }>
): Promise<BaseCommandReceipt<BaseColumnChangeResult>> {
  const { retype } = step;
  const target = {
    containerId,
    columnId: step.columnId,
    ...(step.tagId ? { tagId: step.tagId } : {}),
  };
  const preview = await ops.previewType({
    ...target,
    type: retype.type,
    ...(retype.taskRole ? { taskRole: retype.taskRole } : {}),
  });
  if (!preview.ok) return preview;
  const receipt = await ops.apply({
    kind: 'confirm',
    ...target,
    ...retype,
    confirmation: preview.result,
    expectedLayoutRevision: preview.result.expectedLayoutRevision,
  });
  if (receipt.ok && receipt.result.changeId) step.changeId = receipt.result.changeId;
  return receipt;
}
