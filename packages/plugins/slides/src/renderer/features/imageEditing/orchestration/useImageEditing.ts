import { useSlidesManualSelectionStore } from '../../manualEditing/selection';
import { computed, ref } from 'vue';
import { useLocalization } from '@app/localization';
import { useSlidesStore } from '../../documentRuntime';
import { useManualEditSubmission, useSlidesManualSubmissionStore } from '../../manualEditing/submission';
import { importSlideImage } from './importSlideImage';
import { IMAGE_EDITING_MESSAGES, type ImageEditingMessageKey } from '../definitions/imageEditingMessages';
import { ImageFileUnreadableError } from '../definitions/imageFileUnreadableError';
import { resolveSlidesBackendFailureMessage } from '../../../shared/backendFailureMessages';
import { readFailureDetail } from '../../../shared/failureDetail';
import { warnSlides } from '../../../shared/diagnosticLogging';

export function useImageEditing() {
  const slides = useSlidesStore();
  const manual = useSlidesManualSubmissionStore();
  const manualSelection = useSlidesManualSelectionStore();
  const submission = useManualEditSubmission();
  const busy = ref(false);
  const target = computed(() => manualSelection.selectedTargets.length === 1 ? manualSelection.selectedTarget : null);
  const { message: translate } = useLocalization();
  const message = (key: ImageEditingMessageKey) => translate(`slides.imageEditing.${key}`, IMAGE_EDITING_MESSAGES[key]);
  async function replaceFile(file: File): Promise<void> {
    const selected = target.value;
    if (busy.value || selected?.targetKind !== 'image') return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) { manual.setNotice(message('imageLimit')); return; }
    busy.value = true;
    try {
      // 之前的修改没保存成功时，原因已经在舞台横幅里，不再叠一条提示。
      if (!await submission.flush().then(() => true, () => false)) return;
      const documentId = slides.currentDeckId;
      const revision = manual.history?.revisionId ?? slides.documentBuildState?.versionId;
      if (!documentId) return;
      const image = await importSlideImage(documentId, file);
      if (slides.currentDeckId !== documentId || (manual.history?.revisionId ?? slides.documentBuildState?.versionId) !== revision) {
        manual.setNotice(message('changed'));
        return;
      }
      await submission.enqueue({ operation: { op: 'set_image', targetKind: 'image', target: selected.authoringRef, assetId: image.assetId } }).settled;
    } catch (error) {
      // 后台原文不随界面语言切换：优先显示后台给出的稳定说明键，否则给通用说明，原文进诊断日志。
      if (error instanceof ImageFileUnreadableError) {
        manual.setNotice(message('unreadable'));
      } else {
        warnSlides('ImageEditing', 'replace failed', { detail: readFailureDetail(error) });
        manual.setNotice(resolveSlidesBackendFailureMessage(error, translate) ?? message('failed'));
      }
    } finally {
      busy.value = false;
    }
  }
  return { target, busy, message, replaceFile };
}
