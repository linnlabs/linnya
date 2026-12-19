import { computed, type ComputedRef, type Ref } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';
import { insertDecisionCardRows } from '../functions/insertDecisionCardRows';
import { useConversationDecisionCards } from './useConversationDecisionCards';

/** 主时间线接线：折叠投影之后插入决策卡那一行。Subrun 详情不插。 */
export function useDecisionCardRows(input: {
  readonly conversationId: () => string;
  readonly rows: Readonly<Ref<ConversationVisualRow[]>>;
}): {
  readonly rows: ComputedRef<ConversationVisualRow[]>;
  readonly refreshForJump: () => Promise<readonly DecisionCard[]>;
} {
  const { cards, refreshForJump } = useConversationDecisionCards(input.conversationId);
  let previousRows: ReadonlyMap<string, ConversationVisualRow> = new Map();
  const rows = computed(() => {
    const nextRows = insertDecisionCardRows({
      rows: input.rows.value, cards: cards.value, conversationId: input.conversationId(), previousRows,
    });
    if (nextRows === input.rows.value) return input.rows.value;
    previousRows = new Map(nextRows.map(row => [row.key, row]));
    return [...nextRows];
  });
  return { rows, refreshForJump };
}
