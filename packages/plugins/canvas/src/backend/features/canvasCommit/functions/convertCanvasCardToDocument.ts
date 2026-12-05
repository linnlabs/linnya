import { CanvasElementSchema } from '../../../../shared';
import type {
  CanvasCommand,
  CanvasOperationResult,
} from '../../../../shared/changeset/definitions/canvasCommands';
import type { CanvasWorkingPlan } from '../definitions/canvasWorkingPlan';
import type { CanvasStoredElement } from '../definitions/canvasCommit';
import { appendCanvasPlanChange, resolveCanvasPlanElement } from './canvasPlanChanges';

type ConversionCommand = Extract<CanvasCommand, { op: 'convertToDocument' }>;
/** 类型与正文是一个语义单元：只换一半会得到非法卡片，历史也按这一组整体恢复。 */
const CONVERTED_FIELDS = ['type', 'data'] as const;

function blockReason(
  row: CanvasStoredElement | undefined,
  command: ConversionCommand
): string | null {
  if (!row) return 'element_missing';
  if (row.element.type !== 'text') return 'element_type_mismatch';
  if (row.element.locked) return 'element_locked';
  if ((row.fieldVersions.$existence ?? 0) > command.baseRevision) return 'stale_element';
  // 用户打开面板之后正文又被改过（另一视图或 Agent）：标题与正文都按旧内容生成，必须让用户重来。
  return CONVERTED_FIELDS.some(field => (row.fieldVersions[field] ?? 0) > command.baseRevision)
    ? 'stale_field'
    : null;
}

export function convertCanvasCardToDocument(
  plan: CanvasWorkingPlan,
  command: ConversionCommand
): CanvasOperationResult {
  const id = resolveCanvasPlanElement(plan, command.id),
    row = id ? plan.elements.get(id) : undefined;
  const reason = blockReason(row, command);
  if (reason || !row)
    return {
      index: plan.results.length,
      id: id ?? null,
      status: 'skipped',
      reason,
      fieldResults: CONVERTED_FIELDS.map(field => ({ field, status: 'skipped', reason })),
    };
  const after = CanvasElementSchema.parse({
    ...row.element,
    type: 'document',
    data: { documentId: command.documentId },
    revision: row.element.revision + 1,
    updatedBy: plan.actor.source,
    updatedAt: plan.now,
  });
  appendCanvasPlanChange(plan, row.element, after, [...CONVERTED_FIELDS]);
  return {
    index: plan.results.length,
    id: row.element.id,
    status: 'applied',
    reason: null,
    fieldResults: CONVERTED_FIELDS.map(field => ({ field, status: 'applied', reason: null })),
  };
}
