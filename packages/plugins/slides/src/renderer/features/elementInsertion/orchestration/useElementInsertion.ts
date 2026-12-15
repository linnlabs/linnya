import { useManualEditingEnabled } from '../../manualEditing/selection';
import { useSlidesManualSelectionStore } from '../../manualEditing/selection';
import { computed, ref } from 'vue';
import type { SlidesInsertedObject } from '@plugin/slides/shared/authoringEditing';
import { useLocalization } from '@app/localization';
import { useSlidesStore } from '../../documentRuntime';
import { useSlidesRenderStore } from '../../../store/slidesRenderStore';
import { ImageFileUnreadableError, importSlideImage } from '../../imageEditing';
import { resolveSlidesBackendFailureMessage } from '../../../shared/backendFailureMessages';
import { readFailureDetail } from '../../../shared/failureDetail';
import { warnSlides } from '../../../shared/diagnosticLogging';
import { useManualEditSubmission, useSlidesManualSubmissionStore } from '../../manualEditing/submission';
import { useTextInputSession } from '../../editingInteraction';
import { INSERTION_MESSAGES } from '../definitions/insertionMessages';
import { createInsertedObject } from '../functions/createInsertedObject';
import { resolveInsertionPalette } from '../functions/resolveInsertionPalette';

export function useElementInsertion() {
  const slides = useSlidesStore();
  const render = useSlidesRenderStore();
  const manual = useSlidesManualSubmissionStore();
  const editingEnabled = useManualEditingEnabled();
  const manualSelection = useSlidesManualSelectionStore();
  const submission = useManualEditSubmission();
  const text = useTextInputSession(submission);
  const busy = ref(false);
  const { message: translate } = useLocalization();
  const message = (key: keyof typeof INSERTION_MESSAGES) => translate(key, INSERTION_MESSAGES[key]);
  const available = computed(() => editingEnabled.value && !manual.pendingPageOperation && slides.documentBuildState?.state === 'ready' && !!render.currentSlideRender && !busy.value);

  async function insert(objects: readonly SlidesInsertedObject[], index = slides.currentSlideIndex, insertionImageSources?: ReadonlyMap<string, string>): Promise<void> {
    const documentId = slides.currentDeckId;
    const previousSelection = manualSelection.selectedTargets.map(target => target.elementId).join('\0');
    const result = await submission.enqueue({ operation: { op: 'insert_objects', index, objects }, ...(insertionImageSources ? { insertionImageSources } : {}) }).settled;
    // 等待期间用户已改选、换页或换稿时，不抢走他们的选区。
    if (result.status !== 'presented' || slides.currentDeckId !== documentId || slides.currentSlideIndex !== index || manualSelection.selectedTargets.map(target => target.elementId).join('\0') !== previousSelection) return;
    const [only] = objects;
    manualSelection.requestReveal({ targets: objects.map(object => ({ editKey: object.editKey })), editText: objects.length === 1 && only?.kind === 'text' });
  }
  function insertSimple(kind: 'text' | 'rect' | 'ellipse'): void {
    const size = render.renderModel?.slideSize;
    if (!available.value || !size || text.requestCommit() === 'blocked') return;
    const palette = resolveInsertionPalette(slides.deckPreview?.theme.colors, render.currentSlideRender?.background);
    void insert([createInsertedObject(kind, size, message('slides.insert.placeholder'), `inserted-${crypto.randomUUID()}`, palette)]);
  }
  async function insertImage(file: File): Promise<void> {
    if (!available.value || text.requestCommit() === 'blocked') return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) { manual.setNotice(message('slides.insert.imageLimit')); return; }
    busy.value = true;
    try {
      // 之前的修改没保存成功时，原因已经在舞台横幅里，不再叠一条提示。
      if (!await submission.flush().then(() => true, () => false)) return;
      const documentId = slides.currentDeckId;
      const revision = manual.history?.revisionId ?? slides.documentBuildState?.versionId;
      const index = slides.currentSlideIndex;
      const size = render.renderModel?.slideSize;
      if (!documentId || !size) return;
      const image = await importSlideImage(documentId, file);
      const scale = Math.min(size.width * 0.6 / image.width, size.height * 0.6 / image.height);
      const w = image.width * scale;
      const h = image.height * scale;
      const assetId = image.assetId;
      if (slides.currentDeckId !== documentId || (manual.history?.revisionId ?? slides.documentBuildState?.versionId) !== revision || slides.currentSlideIndex !== index) {
        manual.setNotice(message('slides.insert.changed'));
        return;
      }
      const editKey = `inserted-${crypto.randomUUID()}`;
      await insert([{ kind: 'image', editKey, assetId, fit: 'contain', alt: file.name,
        box: { x: (size.width - w) / 2, y: (size.height - h) / 2, w, h } }], index, new Map([[editKey, image.previewSource]]));
    } catch (error) {
      // 后台原文不随界面语言切换：优先显示后台给出的稳定说明键，否则给通用说明，原文进诊断日志。
      if (error instanceof ImageFileUnreadableError) {
        manual.setNotice(message('slides.insert.imageUnreadable'));
      } else {
        warnSlides('ElementInsertion', 'image insert failed', { detail: readFailureDetail(error) });
        manual.setNotice(
          resolveSlidesBackendFailureMessage(error, translate) ?? message('slides.insert.failed'),
        );
      }
    } finally {
      busy.value = false;
    }
  }
  return { available, busy, message, insertSimple, insertImage };
}
