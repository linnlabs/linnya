import {
  CONVERSATION_CONTROL_SCHEMA_VERSION,
  ConversationControlErrorResponseSchema,
  type ConversationControlErrorCode,
  type ConversationControlConnectionContext,
  type ConversationControlErrorResponse,
} from '@app/schemas';
import {
  LINNYA_CLI_EXIT,
  LinnyaCliError,
} from '../definitions/cli';

export function projectCliError(error: unknown, connection: ConversationControlConnectionContext): ConversationControlErrorResponse {
  const failure = error instanceof LinnyaCliError
    ? error
    : new LinnyaCliError(
        'internal_error',
        error instanceof Error ? error.message : 'Unexpected Linnya CLI failure',
      );
  return ConversationControlErrorResponseSchema.parse({
    schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
    ok: false,
    command: failure.command,
    connection: failure.connection ?? connection,
    error: {
      code: failure.code,
      message: failure.message,
      retryable: failure.retryable,
    },
  });
}

export function exitCodeForError(code: ConversationControlErrorCode): number {
  switch (code) {
    case 'invalid_request': return LINNYA_CLI_EXIT.usage;
    case 'app_not_running':
    case 'stale_connection':
    case 'source_mismatch':
    case 'transport_failure':
      return LINNYA_CLI_EXIT.connection;
    case 'protocol_incompatible': return LINNYA_CLI_EXIT.protocol;
    case 'unauthorized': return LINNYA_CLI_EXIT.unauthorized;
    case 'skill_conflict':
    case 'project_not_empty':
    case 'project_delete_blocked':
    case 'project_name_conflict':
    case 'project_not_found':
    case 'conversation_busy':
    case 'no_active_run':
    case 'run_not_found':
    case 'run_mismatch':
    case 'interaction_mismatch':
    case 'result_unavailable':
    case 'unsupported_runtime_state':
    case 'run_cancelled':
    case 'command_failed':
      return LINNYA_CLI_EXIT.conflict;
    case 'approval_requires_user': return LINNYA_CLI_EXIT.needsUser;
    case 'capability_unavailable': return LINNYA_CLI_EXIT.unavailable;
    case 'internal_error': return LINNYA_CLI_EXIT.internal;
  }
}
