import type { ManualEditQueueEntry } from '../definitions/manualEditQueue';
import type { SubmitManualEditOutcome } from '../definitions/manualEditSubmission';
import type { ManualEditIntent } from '../definitions/manualEditingTypes';
import type { ManualEditingMessageKey, ManualEditingMessageResolver } from '../definitions/manualEditingMessageCatalog';

function staticListAction({ operation, clipboardAction }: ManualEditIntent): ManualEditingMessageKey | null {
  switch (operation.op) {
    case 'insert_blank_slide': return 'slides.manualEditing.action.insertBlankSlide';
    case 'duplicate_slide': return 'slides.manualEditing.action.duplicateSlide';
    case 'delete_slide': return 'slides.manualEditing.action.deleteSlide';
    case 'move_slide': return 'slides.manualEditing.action.moveSlide';
    case 'insert_objects': {
      if (clipboardAction === 'paste') return 'slides.manualEditing.action.pasteObjects';
      if (clipboardAction === 'duplicate') return 'slides.manualEditing.action.duplicateObjects';
      const [object] = operation.objects;
      if (object.kind === 'text') return 'slides.manualEditing.action.insertText';
      if (object.kind === 'image') return 'slides.manualEditing.action.insertImage';
      return object.geometry === 'rect' ? 'slides.manualEditing.action.insertRectangle' : 'slides.manualEditing.action.insertCircle';
    }
    default: return null;
  }
}

export function readStaticSlideListNotice(
  outcome: SubmitManualEditOutcome,
  intent: ManualEditIntent,
  message: ManualEditingMessageResolver,
): string | null {
  if (outcome.status !== 'validation_failed' || outcome.code !== 'slides_not_static') return null;
  const action = staticListAction(intent);
  return action && message('slides.manualEditing.notice.nonStatic', { action: message(action) });
}

// 构建失败的 summary 是给模型读的英文原文，界面按稳定 code 的类别给出本地化说明，不解析 summary。
const IMAGE_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  'slides.asset.local_source_unavailable',
  'slides.asset.store_unavailable',
  'slides.svg.source_unavailable',
  'slides.svg.store_unavailable',
]);

function buildFailureMessage(code: string): ManualEditingMessageKey {
  if (IMAGE_UNAVAILABLE_CODES.has(code)) return 'slides.manualEditing.error.buildImageUnavailable';
  if (code.startsWith('slides.environment.')) return 'slides.manualEditing.error.buildEnvironmentUnavailable';
  return 'slides.manualEditing.error.buildFailed';
}

// 校验失败的 message 是后台给日志的中文原文；界面同样按 code 归类给本地化说明。
const SOURCE_STRUCTURE_CODES: ReadonlySet<string> = new Set([
  'compose_not_found',
  'compose_ambiguous',
  'manual_edits_not_literal',
  'manual_edits_invalid',
  'slides_not_static',
  'slide_declaration_invalid',
  'slide_structure_invalid',
]);

function validationFailureMessage(code: string): ManualEditingMessageKey {
  if (SOURCE_STRUCTURE_CODES.has(code)) return 'slides.manualEditing.error.validationSourceStructure';
  switch (code) {
    case 'operation_invalid':
    case 'insert_index_invalid': return 'slides.manualEditing.error.validationTargetChanged';
    case 'source_too_large': return 'slides.manualEditing.error.validationSourceTooLarge';
    case 'document_not_found': return 'slides.manualEditing.error.validationDocumentMissing';
    case 'history_empty': return 'slides.manualEditing.error.validationHistoryEmpty';
    default: return 'slides.manualEditing.error.saveFailed';
  }
}

export function readManualEditErrorMessage(
  outcome: SubmitManualEditOutcome,
  message: ManualEditingMessageResolver,
): string | null {
  switch (outcome.status) {
    case 'committed':
      return null;
    case 'snapshot_unavailable':
      return message('slides.manualEditing.error.snapshotUnavailable');
    case 'validation_failed':
      return message(validationFailureMessage(outcome.code));
    case 'build_failed':
      return message(buildFailureMessage(outcome.code));
    case 'conflict':
      if (outcome.reason === 'draft_present') return message('slides.manualEditing.error.draftPresent');
      if (outcome.reason === 'command_reused') return message('slides.manualEditing.error.commandReused');
      return message('slides.manualEditing.error.staleBase');
  }
}

export function describeManualEditQueueFailure(
  error: string,
  active: ManualEditQueueEntry,
  waiting: readonly ManualEditQueueEntry[],
  message: ManualEditingMessageResolver,
): string {
  return [
    error,
    ...(waiting.length ? [message('slides.manualEditing.error.dependentEditsBlocked')] : []),
    ...([active, ...waiting].some(entry => entry.intent.operation.op === 'set_text_content')
      ? [message('slides.manualEditing.error.textDraftRetained')] : []),
  ].join(' ');
}
