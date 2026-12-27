import type { CustomAgentMutationResult } from '@app/schemas/custom-agent-requests';
import type { CustomAgentMessageKey } from '../definitions/customAgentMessageCatalog';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';

export type CustomAgentFailure = Extract<CustomAgentMutationResult, { status: 'failed' }>;

const FAILURE_MESSAGE_KEYS = {
  name_conflict: 'customAgents.error.nameConflict',
  version_conflict: 'customAgents.error.versionConflict',
  not_found: 'customAgents.error.notFound',
  deleted: 'customAgents.error.deleted',
  purged: 'customAgents.error.purged',
  restore_expired: 'customAgents.error.restoreExpired',
  not_deleted: 'customAgents.error.notDeleted',
  project_not_found: 'customAgents.error.projectNotFound',
} as const satisfies Record<CustomAgentFailure['code'], CustomAgentMessageKey>;

/** 业务失败码映射到界面文案；新增失败码时此处会静态报类型错。 */
export function resolveCustomAgentFailureMessage(
  failure: CustomAgentFailure,
  message: CustomAgentMessageResolver,
): string {
  return message(FAILURE_MESSAGE_KEYS[failure.code]);
}
