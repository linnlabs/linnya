import { requestExportArtifactTarget } from '@plugin/renderer/exportArtifact';
import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { saveSlidesDocument } from '../../documentRuntime';
import { slidesApi } from '../../../services/slidesApi';
import { useSlidesStore } from '../../documentRuntime';
import type { PresentationExportUiFormat } from '../definitions/presentationExportUi';
import {
  buildPresentationExportRequest,
  buildPresentationExportTargetRequest,
} from '../functions/presentationExportOptions';
import { usePresentationExportStore } from '../store/presentationExportStore';
import { usePresentationExportMessages } from '../ui/usePresentationExportMessages';

export async function runPresentationExport(format: PresentationExportUiFormat): Promise<void> {
  const exportStore = usePresentationExportStore();
  const slidesStore = useSlidesStore();
  const nodeId = slidesStore.currentDeckId;
  if (!nodeId || exportStore.activeDialog !== format || exportStore.isExporting) return;

  const message = usePresentationExportMessages();
  exportStore.startExport();
  try {
    const targetResult = await requestExportArtifactTarget(
      buildPresentationExportTargetRequest({
        title: slidesStore.deckPreview?.title ?? '演示文稿',
        format,
        message,
      }),
    );
    if (targetResult.status === 'cancelled') {
      exportStore.finishExport();
      return;
    }

    await saveSlidesDocument(nodeId);

    const exportId = globalThis.crypto.randomUUID();
    const stopProgress = format === 'images'
      ? slidesApi.onPresentationImageExportProgress(progress => {
          if (progress.exportId === exportId) {
            exportStore.updateImageProgress(progress.completedPages, progress.totalPages);
          }
        })
      : null;
    const result = await slidesApi.exportPresentation(
      buildPresentationExportRequest({
        nodeId,
        targetToken: targetResult.target.token,
        exportId,
        format,
        chartMode: exportStore.chartMode,
        imageWidthPx: exportStore.imageWidthPx,
      }),
    ).finally(() => stopProgress?.());
    exportStore.finishExport();
    exportStore.close();
    showWorkspaceNotification(message('slides.export.notice.exported', { fileName: result.fileName }), 'success', 2500);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    exportStore.failExport(reason);
    showWorkspaceNotification(message('slides.export.notice.failed', { reason }), 'error', 4000);
  }
}
