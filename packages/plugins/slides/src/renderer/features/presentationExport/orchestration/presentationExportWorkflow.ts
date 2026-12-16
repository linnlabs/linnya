import { useLocalization } from '@app/localization';
import { requestExportArtifactTarget } from '@plugin/renderer/exportArtifact';
import { documentSaveNotificationKey, hideWorkspaceNotification, showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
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
import { describePresentationExportFailure } from '../functions/describePresentationExportFailure';
import type { PresentationExportFailure } from '../definitions/presentationExportFailure';
import { readSlidesBackendFailureMessageRef } from '../../../shared/backendFailureMessages';
import { readFailureDetail } from '../../../shared/failureDetail';
import { warnSlides } from '../../../shared/diagnosticLogging';

export async function runPresentationExport(format: PresentationExportUiFormat): Promise<void> {
  const exportStore = usePresentationExportStore();
  const slidesStore = useSlidesStore();
  const nodeId = slidesStore.currentDeckId;
  if (!nodeId || exportStore.activeDialog !== format || exportStore.isExporting) return;

  const recoveryKey = documentSaveNotificationKey(nodeId);
  const message = usePresentationExportMessages();
  const { message: translate } = useLocalization();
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

    try {
      await saveSlidesDocument(nodeId);
      // 保存已完成，即使后续导出失败也不应继续显示未保存。
      hideWorkspaceNotification(recoveryKey);
    } catch (error) {
      // 保存屏障的说明本来就是写给用户的，照原样给出，用户处理后再导出。
      fail({ reason: 'save_blocked', explanation: error instanceof Error ? error.message : String(error) });
      return;
    }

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
    showWorkspaceNotification(message('slides.export.notice.exported', { fileName: result.fileName }), 'success');
  } catch (error) {
    const detail = readFailureDetail(error);
    warnSlides('PresentationExport', 'export failed', { format, detail });
    const backendMessage = readSlidesBackendFailureMessageRef(error);
    if (backendMessage) {
      fail({
        reason: 'backend_message',
        messageKey: backendMessage.key,
        ...(backendMessage.params ? { messageParams: backendMessage.params } : {}),
        detail,
      });
    } else {
      fail({ reason: 'unexpected', detail });
    }
  }

  function fail(failure: PresentationExportFailure): void {
    exportStore.failExport(failure);
    showWorkspaceNotification(
      describePresentationExportFailure(failure, message, translate).notice,
      'error',
      failure.reason === 'save_blocked' ? { recoveryKey } : undefined,
    );
  }
}
