import { createUserFacingMessage } from '@app/schemas';
import { DocumentHistoryError } from '@plugin/backend/documentHistory';
import { PluginDocumentImageAssetError } from '@plugin/backend/documentImageAsset';
import {
  SLIDES_IPC,
  type OperationResult,
  type SlidesBackendFailureMessageKey,
  type SlidesIpcChannel,
} from '@plugin/slides/shared/ipc';
import { CodegenPresentationError } from '../codegen/CodegenPresentationError';
import { PresentationBuildFailureError } from '../features/presentationBuildFailure/definitions/presentationBuildFailure';
import { PresentationExportWriteError } from '../features/presentationExport/definitions/presentationExportErrors';
import {
  PresentationCopyDocumentChangedError,
  PresentationCopyUnsupportedTargetError,
  PresentationImageImportUnavailableError,
} from '../features/presentationManualEditing/definitions/presentationObjectTransferErrors';
import { SlidesPageRasterizationError } from '../features/presentationPageRasterization/definitions/presentationPageRasterization';
import {
  PresentationNotFoundError,
  PresentationUnresolvedDraftError,
} from '../persistence/definitions/presentationRepository';
import { readSlidesIpcErrorMessage } from './contracts';

export type SlidesIpcFailureResult = Extract<OperationResult<never>, { success: false }>;

/**
 * 把后台异常映射到用户可据此动手解决的稳定文案键；
 * 内部错误（参数校验、协议不匹配、worker/数据库异常等）返回 null，
 * 让界面按操作给简短兜底说明，避免给用户无能为力的故障硬配指导文案。
 */
export function resolveSlidesBackendFailureMessageKey(
  error: unknown,
  channel: SlidesIpcChannel,
): SlidesBackendFailureMessageKey | null {
  if (error instanceof PresentationNotFoundError) {
    return 'slides.backendError.documentNotFound';
  }
  if (error instanceof DocumentHistoryError && error.code === 'document_not_found') {
    return 'slides.backendError.documentNotFound';
  }
  if (error instanceof CodegenPresentationError) {
    if (error.errorCode === 4) {
      return 'slides.backendError.documentNotFound';
    }
    if (error.errorCode === 8 && channel === SLIDES_IPC.sourceSlices) {
      return 'slides.backendError.sourceSelectionStale';
    }
    return null;
  }
  if (error instanceof PresentationUnresolvedDraftError) {
    return 'slides.backendError.unresolvedDraft';
  }
  if (error instanceof PresentationImageImportUnavailableError) {
    return 'slides.backendError.imageStoreUnavailable';
  }
  if (error instanceof PluginDocumentImageAssetError) {
    switch (error.failure) {
      case 'invalid_media':
        return 'slides.backendError.imageInvalidFormat';
      case 'media_limit_exceeded':
        return 'slides.backendError.imageTooLarge';
      case 'store_unavailable':
      case 'managed_asset_unavailable':
        return 'slides.backendError.imageStoreUnavailable';
      default:
        return null;
    }
  }
  if (error instanceof PresentationBuildFailureError) {
    switch (error.failure.code) {
      case 'slides.asset.store_unavailable':
      case 'slides.svg.store_unavailable':
        return 'slides.backendError.imageStoreUnavailable';
      case 'slides.asset.local_source_unavailable':
      case 'slides.svg.source_unavailable':
        return 'slides.backendError.presentationImageUnavailable';
      case 'slides.asset.invalid_media':
        return 'slides.backendError.imageInvalidFormat';
      case 'slides.asset.image_budget_exceeded':
        return 'slides.backendError.imageTooLarge';
      default:
        return null;
    }
  }
  if (error instanceof PresentationCopyDocumentChangedError) {
    return 'slides.backendError.copyDocumentChanged';
  }
  if (error instanceof PresentationCopyUnsupportedTargetError) {
    return 'slides.backendError.copyUnsupportedTarget';
  }
  if (error instanceof PresentationExportWriteError) {
    return error.kind === 'disk_full'
      ? 'slides.backendError.exportDiskFull'
      : 'slides.backendError.exportTargetUnwritable';
  }
  if (
    error instanceof SlidesPageRasterizationError &&
    error.code === 'slides.page-raster.pixel_budget_exceeded'
  ) {
    return 'slides.backendError.exportResolutionTooLarge';
  }
  return null;
}

export function createSlidesIpcOperationFailure(
  error: unknown,
  channel: SlidesIpcChannel,
): SlidesIpcFailureResult {
  const diagnostic = readSlidesIpcErrorMessage(error);
  const key = resolveSlidesBackendFailureMessageKey(error, channel);
  if (!key) {
    return {
      success: false,
      error: diagnostic,
    };
  }
  return {
    success: false,
    error: diagnostic,
    userMessage: createUserFacingMessage(key, { diagnostic }),
  };
}
