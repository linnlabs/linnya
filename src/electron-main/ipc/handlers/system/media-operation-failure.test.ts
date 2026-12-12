import { describe, expect, it } from 'vitest';
import {
  MediaAudioDataEmptyError,
  MediaFileExtensionNotAllowedError,
  MediaInvalidFilePathError,
  MediaPathNotAllowedError,
  MediaPathNotFileError,
  MediaSourceWindowNotFoundError,
  MediaUnknownMimeTypeError,
} from '../../../../features/system/media/definitions/mediaErrors';
import { createMediaOperationFailure } from './media-operation-failure';

describe('createMediaOperationFailure', () => {
  it('maps predictable media errors to stable user message keys', () => {
    expect(createMediaOperationFailure(
      new MediaInvalidFilePathError('loadImageAsDataUrl'),
      'system.media.image.loadFailed',
    ).userMessage?.key).toBe('system.media.file.invalidPath');

    expect(createMediaOperationFailure(
      new MediaUnknownMimeTypeError('/tmp/image.bin'),
      'system.media.image.loadFailed',
    ).userMessage?.key).toBe('system.media.image.unknownMimeType');

    expect(createMediaOperationFailure(
      new MediaPathNotFileError('/tmp/images'),
      'system.media.generatedImage.loadFailed',
    ).userMessage?.key).toBe('system.media.file.notFile');

    expect(createMediaOperationFailure(
      new MediaPathNotAllowedError('/etc/passwd'),
      'system.media.image.loadFailed',
    ).userMessage?.key).toBe('system.media.file.invalidPath');

    expect(createMediaOperationFailure(
      new MediaFileExtensionNotAllowedError('/tmp/file.txt', 'image'),
      'system.media.image.loadFailed',
    ).userMessage?.key).toBe('system.media.file.invalidPath');

    expect(createMediaOperationFailure(
      new MediaAudioDataEmptyError(),
      'system.media.audio.saveFailed',
    ).userMessage?.key).toBe('system.media.audio.emptyData');

    expect(createMediaOperationFailure(
      new MediaSourceWindowNotFoundError(),
      'system.media.dialog.openFailed',
    ).userMessage?.key).toBe('system.media.dialog.sourceWindowMissing');
  });

  it('reports missing files with a stable message and hides unexpected system diagnostics', () => {
    const missing = Object.assign(new Error('ENOENT: stat /tmp/example/image.png'), { code: 'ENOENT' });
    expect(createMediaOperationFailure(missing, 'system.media.file.sizeFailed')).toEqual({
      success: false,
      error: 'Media file not found.',
      userMessage: { key: 'system.media.file.notFound' },
    });

    const unexpected = Object.assign(new Error('EACCES: read /tmp/example/image.png'), { code: 'EACCES' });
    expect(createMediaOperationFailure(unexpected, 'system.media.image.loadFailed')).toEqual({
      success: false,
      error: 'Could not complete the media operation.',
      userMessage: { key: 'system.media.image.loadFailed' },
    });
  });
});
