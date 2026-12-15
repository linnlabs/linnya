import { useManualEditingEnabled } from '../../manualEditing/selection';
import { useSlidesManualSelectionStore } from '../../manualEditing/selection';
import type { ManualEditSubmissionPort } from '../../manualEditing/submission';
import { computed, ref, watch } from 'vue';
import { useLocalization } from '@app/localization';
import { useSlidesStore } from '../../documentRuntime';
import { useSlidesManualSubmissionStore } from '../../manualEditing/submission';
import { ownsDocumentShortcut, useTextInputSession } from '../../editingInteraction';
import { slidesApi } from '../../../services/slidesApi';
import { useSlidesElementClipboardStore } from '../store/slidesElementClipboardStore';
import type { SlideClipboardContent } from '../definitions/elementClipboard';
import type { SlidesInsertedObject } from '@plugin/slides/shared/authoringEditing';
import { advanceClipboardPastPlacedObjects, offsetForPaste } from '../functions/clipboardPlacement';
import { useManualEditingLocalization } from '../../manualEditing/ui';
import { resolveSlidesBackendFailureMessage } from '../../../shared/backendFailureMessages';
import { readFailureDetail } from '../../../shared/failureDetail';
import { warnSlides } from '../../../shared/diagnosticLogging';

/** 同稿会话剪贴板保存完整作者值；粘贴每次生成新身份，切稿即清空。 */
export function createElementClipboard(submission: ManualEditSubmissionPort) {
  const slides = useSlidesStore();
  const manual = useSlidesManualSubmissionStore();
  const editingEnabled = useManualEditingEnabled();
  const manualSelection = useSlidesManualSelectionStore();
  const clipboard = useSlidesElementClipboardStore();
  const text = useTextInputSession(submission);
  const busy = ref(false);
  const { manualEditingMessage } = useManualEditingLocalization();
  const { message: translate } = useLocalization();
  watch(() => slides.currentDeckId, () => clipboard.write(null));
  const canCopy = computed(() => editingEnabled.value && !busy.value && manualSelection.selectedTargets.length > 0
    && manualSelection.selectedTargets.every(target => target.capabilities.includes('copy')));
  const canInsert = computed(() => editingEnabled.value && !busy.value && !manual.pendingPageOperation && slides.documentBuildState?.state === 'ready');
  const canPaste = computed(() => canInsert.value && clipboard.content?.documentId === slides.currentDeckId);
  /** 读取已提交的作者值；复制写入剪贴板，重复直接粘贴，不覆盖用户已复制的内容。 */
  async function readSelection(): Promise<SlideClipboardContent | null> {
    if (!canCopy.value || text.requestCommit() === 'blocked') return null;
    const targets = manualSelection.selectedTargets.map(target => target.authoringRef);
    busy.value = true;
    try {
      // 之前的修改没保存成功时，原因已经在舞台横幅里，不再叠一条提示。
      if (!await submission.flush().then(() => true, () => false)) return null;
      const documentId = slides.currentDeckId;
      const state = slides.documentBuildState;
      if (!documentId || state?.state !== 'ready') return null;
      // flush 等待保存，正式画面可能仍在刷新；复制应读取已提交的作者值。
      const objects = await slidesApi.copyObjects(documentId, manual.history?.revisionId ?? state.versionId, targets);
      return slides.currentDeckId === documentId ? { documentId, objects } : null;
    } catch (error) {
      // 后台原文不随界面语言切换：优先显示后台给出的稳定说明键，否则给通用说明，原文进诊断日志。
      warnSlides('ElementClipboard', 'copy failed', { detail: readFailureDetail(error) });
      manual.setNotice(
        resolveSlidesBackendFailureMessage(error, translate)
          ?? manualEditingMessage('slides.manualEditing.error.copyFailed'),
      );
      return null;
    } finally {
      busy.value = false;
    }
  }
  async function copy(): Promise<boolean> {
    const content = await readSelection();
    if (content) clipboard.write(content);
    return content !== null;
  }
  function pasteContent(content: SlideClipboardContent, clipboardAction: 'paste' | 'duplicate'): readonly SlidesInsertedObject[] | null {
    if (text.requestCommit() === 'blocked') return null;
    const objects = offsetForPaste(content.objects);
    const documentId = slides.currentDeckId;
    const index = slides.currentSlideIndex;
    const previousSelection = manualSelection.selectedTargets.map(target => target.elementId).join('\0');
    const ticket = submission.enqueue({ operation: { op: 'insert_objects', index, objects }, clipboardAction });
    void ticket.settled.then(result => {
      // 与插入一致：呈现后选中副本，便于继续拖动；等待期间用户已改选或换页则不打扰。
      if (result.status !== 'presented' || slides.currentDeckId !== documentId || slides.currentSlideIndex !== index
        || manualSelection.selectedTargets.map(target => target.elementId).join('\0') !== previousSelection) return;
      manualSelection.requestReveal({ targets: objects.map(object => ({ editKey: object.editKey })) });
    });
    return objects;
  }
  function paste(): void {
    const content = clipboard.content;
    if (!canPaste.value || !content) return;
    const objects = pasteContent(content, 'paste');
    // 连续粘贴逐次错开，不叠在同一位置。
    if (objects) clipboard.write({ documentId: content.documentId, objects });
  }
  async function duplicate(): Promise<void> {
    const content = await readSelection();
    if (!content || !canInsert.value) return;
    const objects = pasteContent(content, 'duplicate');
    const copied = clipboard.content;
    if (!objects || !copied) return;
    const advanced = advanceClipboardPastPlacedObjects(copied, content.documentId, objects);
    if (advanced) clipboard.write(advanced);
  }
  function handleClipboardShortcut(event: KeyboardEvent): void {
    if (!editingEnabled.value || !ownsDocumentShortcut(event) || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (!['c', 'v', 'd'].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (key === 'c') void copy(); else if (key === 'v') paste(); else void duplicate();
  }
  return { canCopy, canPaste, copy, paste, duplicate, handleClipboardShortcut };
}
