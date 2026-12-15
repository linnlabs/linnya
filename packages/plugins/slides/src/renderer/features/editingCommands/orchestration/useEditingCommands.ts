import { useManualEditingEnabled } from '../../manualEditing/selection';
import { useSlidesManualSelectionStore } from '../../manualEditing/selection';
import type { ManualEditSubmissionPort } from '../../manualEditing/submission';
import { useSlidesRenderStore } from '../../../store/slidesRenderStore';
import { useSlidesStore } from '../../documentRuntime';
import { arrangeSelection } from '../functions/arrangeSelection';
import type { SelectionArrangement } from '../definitions/selectionArrangement';
import { computed, nextTick } from 'vue';
import { editableTextEqual } from '@plugin/slides/shared/authoringEditing';
import { collectPresentedManualTargets } from '../../manualEditing/selection';
import { useSlidesManualSubmissionStore } from '../../manualEditing/submission';
import { useManualEditingLocalization } from '../../manualEditing/ui';
import { ownsDocumentShortcut, useSlidesEditingInteractionStore, useTextInputSession } from '../../editingInteraction';
import type { EditingCommandMessageKey } from '../definitions/editingCommandMessages';

/** 文档动作先交接输入，随后进入唯一串行队列；不创建第二套保存或撤销模型。 */
export function createEditingCommands(submission: ManualEditSubmissionPort) {
  const render = useSlidesRenderStore();
  const slides = useSlidesStore();
  const manual = useSlidesManualSubmissionStore();
  const editingEnabled = useManualEditingEnabled();
  const manualSelection = useSlidesManualSelectionStore();
  const editing = useSlidesEditingInteractionStore();
  const text = useTextInputSession(submission);
  const { manualEditingMessage } = useManualEditingLocalization();
  const hasDraft = computed(() => editing.textSession.phase === 'editing'
    && !editableTextEqual(editing.textSession.draft, editing.textSession.baseline));
  const pending = computed(() => manual.submission.phase === 'submitting' || manual.queue.length > 0);
  // 只有保留下来的失败文字是“还没保存的修改”。其他写入失败时预览已经撤回，没有东西待保存，
  // 原因由舞台横幅说明；撤销记录没有被失败的写入改动，照常可用。
  const hasUnsavedText = computed(() => editing.textDrafts.some(draft => draft.status === 'failed'));
  const canUndo = computed(() => !hasUnsavedText.value && ((manual.history?.undoDepth ?? 0) > 0 || hasDraft.value || pending.value));
  const canRedo = computed(() => !hasUnsavedText.value && !hasDraft.value && !pending.value && (manual.history?.redoDepth ?? 0) > 0);
  const saveStatus = computed<EditingCommandMessageKey>(() => {
    if (hasUnsavedText.value) return 'slides.editingCommands.failed';
    if (hasDraft.value || manualSelection.translationPreview !== null) return 'slides.editingCommands.editing';
    if (pending.value) return 'slides.editingCommands.saving';
    if (manual.pendingPresentationRevision !== null) return 'slides.editingCommands.refreshing';
    if (manual.historyError) return 'slides.editingCommands.historyUnavailable';
    return 'slides.editingCommands.saved';
  });
  async function runHistory(action: 'undo' | 'redo'): Promise<void> {
    if (text.requestCommit() === 'blocked') {
      manual.setNotice(manualEditingMessage('slides.manualEditing.error.compositionUnfinished'));
      return;
    }
    try {
      await submission.flush();
      if ((action === 'undo' ? manual.history?.undoDepth : manual.history?.redoDepth) === 0 || !manual.history) return;
      manualSelection.clearSelection();
      const settlement = await submission.enqueue({ operation: { op: action } }).settled;
      if (settlement.status !== 'presented' || !settlement.focus) return;
      // 让用户看见被撤销的修改：先跳到恢复后的页，换页清空选区之后再请求重新选中。
      const index = Math.min(settlement.focus.slideIndex, slides.slideCount - 1);
      if (index >= 0 && index !== slides.currentSlideIndex) {
        slides.setCurrentSlide(index);
        await nextTick();
      }
      if (settlement.focus.targets.length > 0) manualSelection.requestReveal({ targets: settlement.focus.targets });
    } catch (error) {
      // 写入失败已由队列记录；这里只补充未写入的原因，不能伪造一次保存失败。
      if (!manual.errorMessage) manual.setNotice(error instanceof Error ? error.message : manualEditingMessage('slides.manualEditing.error.saveFailed'));
    }
  }
  function setLayer(direction: 'front' | 'back' | 'forward' | 'backward'): void {
    const target = manualSelection.selectedTargets.length === 1 ? manualSelection.selectedTarget : null;
    if (!target || text.requestCommit() === 'blocked') return;
    submission.enqueue({ operation: { op: 'set_layer', target: target.authoringRef, direction } });
  }
  function arrange(action: SelectionArrangement): void {
    const slide = render.currentSlideRender;
    const size = render.renderModel?.slideSize;
    if (!slide || !size || text.requestCommit() === 'blocked') return;
    const targets = collectPresentedManualTargets(slide.elements, {
      transientTranslation: manualSelection.translationPreview, pendingTranslations: manual.pendingTranslations,
      pendingVisuals: manual.pendingVisuals, queuedIntents: manual.queuedIntents,
    }).filter(target => manualSelection.selectedTargets.some(selected => selected.elementId === target.elementId));
    const intent = arrangeSelection(targets, action, size);
    if (intent) submission.enqueue(intent);
  }
  function handleHistoryShortcut(event: KeyboardEvent): void {
    if (!editingEnabled.value || !ownsDocumentShortcut(event) || !(event.metaKey || event.ctrlKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    const action = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && !event.shiftKey ? 'redo' : null;
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && (action === 'undo' ? canUndo.value : canRedo.value)) void runHistory(action);
  }
  return { setLayer, canUndo, canRedo, saveStatus, runHistory, handleHistoryShortcut, arrange };
}
