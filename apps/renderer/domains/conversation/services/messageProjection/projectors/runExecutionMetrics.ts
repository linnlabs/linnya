import type { SSERunExecutionMetricsEvent } from '@linnlabs/linnkit/contracts';

import { projectConversationContextUsage } from '@app/schemas';
import type { MessageProjectionState, ProjectionResult } from '../state';
import { patchTurnRoot } from '../helpers/patchTurnRoot';

/** 将服务端执行统计归档到开启本轮的消息。 */
export function projectRunExecutionMetricsEvent(
  state: MessageProjectionState,
  event: SSERunExecutionMetricsEvent,
): ProjectionResult {
  patchTurnRoot(state, event, {
    agent_work: {
      duration_ms: event.duration_ms,
      ended_at: event.timestamp,
      outcome: event.outcome,
    },
    ...(event.context_usage
      ? { context_usage: projectConversationContextUsage(event.context_usage) }
      : {}),
  });
  return { success: true, newState: state };
}
