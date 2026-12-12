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
    case 'build_failed':
      return outcome.message;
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
