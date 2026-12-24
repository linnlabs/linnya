import {
  createOperationFailure,
  createUserFacingMessage,
  type OperationFailure,
} from '@app/schemas/user-facing-message';
import {
  MediaAudioDataEmptyError,
  MediaFileExtensionNotAllowedError,
  MediaInvalidFilePathError,
  MediaPathNotAllowedError,
  MediaPathNotFileError,
  MediaSourceWindowNotFoundError,
  MediaUnknownMimeTypeError,
} from '../../../../features/system/media/definitions/mediaErrors';
import { isMediaFileMissing } from '../../../../features/system/media/functions/resolveManagedReadPath';

export type MediaOperationFallbackKey =
  | 'system.media.dialog.openFailed'
  | 'system.media.image.loadFailed'
  | 'system.media.image.embedFailed'
  | 'system.media.generatedImage.loadFailed'
  | 'system.media.image.statFailed'
  | 'system.media.audio.saveFailed'
  | 'system.media.audio.loadFailed'
  | 'system.media.file.sizeFailed';

export function createMediaOperationFailure(
  error: unknown,
  fallbackKey: MediaOperationFallbackKey,
): OperationFailure {
  // 文件系统诊断可能含原始地址；IPC 只返回调用方可消费的稳定消息。
  if (isMediaFileMissing(error)) {
    return createOperationFailure('Media file not found.', createUserFacingMessage('system.media.file.notFound'));
  }
  if (
    error instanceof MediaInvalidFilePathError ||
    error instanceof MediaPathNotAllowedError ||
    error instanceof MediaFileExtensionNotAllowedError
  ) {
    return createOperationFailure(
      'The media file path is invalid or not allowed.',
      createUserFacingMessage('system.media.file.invalidPath'),
    );
  }

  return createOperationFailure('Could not complete the media operation.', createUserFacingMessage(
    getMediaFailureKey(error, fallbackKey),
  ));
}

function getMediaFailureKey(error: unknown, fallbackKey: MediaOperationFallbackKey): string {
  if (error instanceof MediaUnknownMimeTypeError) {
    return 'system.media.image.unknownMimeType';
  }
  if (error instanceof MediaPathNotFileError) {
    return 'system.media.file.notFile';
  }

  if (error instanceof MediaAudioDataEmptyError) {
    return 'system.media.audio.emptyData';
  }

  if (error instanceof MediaSourceWindowNotFoundError) {
    return 'system.media.dialog.sourceWindowMissing';
  }

  return fallbackKey;
}
