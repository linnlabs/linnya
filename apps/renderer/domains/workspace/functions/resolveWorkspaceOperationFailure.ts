import { parseUserFacingMessage } from '@app/schemas';
import { getWorkspaceOperationFailure } from '../definitions/workspaceOperationError';
import { WORKSPACE_MESSAGE_FALLBACKS } from '../definitions/workspaceMessageCatalog';
import type { WorkspaceOperationFailure } from '../definitions/workspaceOperationFailure';
import type { WorkspaceMessageKey, WorkspaceMessageResolver } from '../definitions/workspaceMessages';

function isWorkspaceMessageKey(key: string): key is WorkspaceMessageKey {
  return Object.prototype.hasOwnProperty.call(WORKSPACE_MESSAGE_FALLBACKS, key);
}

export function resolveWorkspaceOperationFailure(
  failure: WorkspaceOperationFailure,
  workspaceMessage: WorkspaceMessageResolver,
  fallbackKey: WorkspaceMessageKey,
): string {
  const message = parseUserFacingMessage(failure.userMessage);
  if (message && isWorkspaceMessageKey(message.key)) {
    return workspaceMessage(message.key, message.params);
  }

  return workspaceMessage(fallbackKey);
}

/** 捕获处用：操作层抛出的 WorkspaceOperationError 说明具体原因（例如重名），其余异常只能说明哪一步失败。 */
export function resolveWorkspaceOperationError(
  error: unknown,
  workspaceMessage: WorkspaceMessageResolver,
  fallbackKey: WorkspaceMessageKey,
): string {
  const failure = getWorkspaceOperationFailure(error);
  return failure
    ? resolveWorkspaceOperationFailure(failure, workspaceMessage, fallbackKey)
    : workspaceMessage(fallbackKey);
}
