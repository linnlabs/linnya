import type { MessageWindowSnapshot, WindowMessageRow } from '../definitions/messageWindow';
import type { UiMessagesWindowReadyDto } from '../definitions/uiMessagesDto';

export function createMessageWindowSnapshot(
  dto: UiMessagesWindowReadyDto,
  rows: readonly WindowMessageRow[],
): MessageWindowSnapshot {
  return {
    conversationId: dto.conversation_id,
    rows,
    latestContextUsage: dto.latest_context_usage,
    leadingTurn: dto.leading_turn,
    foldableTurnIds: dto.foldable_turn_ids,
    hasMoreBefore: dto.has_more_before,
    hasMoreAfter: dto.has_more_after,
    prevCursor: dto.prev_cursor,
    nextCursor: dto.next_cursor,
    revision: dto.revision,
  };
}
