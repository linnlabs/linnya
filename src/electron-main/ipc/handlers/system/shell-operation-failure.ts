import { errorToString as getErrorMessage } from '@linnya/foundation';
import {
  createOperationFailure,
  createUserFacingMessage,
} from '@app/schemas/user-facing-message';
import {
  ShellExternalUrlInvalidError,
  ShellExternalUrlRequiredError,
  ShellExternalUrlUnsupportedProtocolError,
  ShellItemPathRequiredError,
} from '../../../../features/system/shell/definitions/shellErrors';

export type ShellOperationFallbackKey =
  | 'system.shell.external.openFailed'
  | 'system.shell.item.showInFolderFailed';

function failure(error: unknown, key: string) {
  const diagnostic = getErrorMessage(error);
  return createOperationFailure(
    diagnostic,
    createUserFacingMessage(key, { diagnostic }),
  );
}

export function createShellOperationFailure(
  error: unknown,
  fallbackKey: ShellOperationFallbackKey,
) {
  if (fallbackKey === 'system.shell.item.showInFolderFailed') {
    if (error instanceof ShellItemPathRequiredError) {
      return createOperationFailure(error.message, createUserFacingMessage('system.shell.item.pathRequired'));
    }
    // 定位失败的系统错误可能含目标路径，Renderer 只需要稳定的失败结果。
    return createOperationFailure(
      'Could not show the item in the file manager.',
      createUserFacingMessage(fallbackKey),
    );
  }

  if (error instanceof ShellExternalUrlRequiredError) {
    return failure(error, 'system.shell.external.urlRequired');
  }

  if (error instanceof ShellExternalUrlInvalidError) {
    return failure(error, 'system.shell.external.urlInvalid');
  }

  if (error instanceof ShellExternalUrlUnsupportedProtocolError) {
    return failure(error, 'system.shell.external.unsupportedProtocol');
  }

  return failure(error, fallbackKey);
}
