import type { SSEContextUsageSnapshotEvent } from '@linnlabs/linnkit/contracts';

import { projectConversationContextUsage } from '@app/schemas';
import type { MessageProjectionState, ProjectionResult } from '../state';
import { patchTurnRoot } from '../helpers/patchTurnRoot';

/** 将运行中的最新成功 Prompt 快照原子写入开启当前 execution 的消息。 */
export function projectContextUsageSnapshotEvent(
  state: MessageProjectionState,
  event: SSEContextUsageSnapshotEvent,
): ProjectionResult {
  patchTurnRoot(state, event, { context_usage: projectConversationContextUsage(event.context_usage) });
  return { success: true, newState: state };
}
