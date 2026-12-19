import { computed, type ComputedRef, type Ref } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';
import { insertDecisionCardRows } from '../functions/insertDecisionCardRows';
import { useConversationDecisionCards } from './useConversationDecisionCards';

export interface DecisionCardRowsController {
  readonly rows: ComputedRef<ConversationVisualRow[]>;
  ensureCardsForJump(decisionCardId: string, signal?: AbortSignal): Promise<readonly DecisionCard[]>;
}

/** 主时间线接线：折叠投影之后插入决策卡那一行。Subrun 详情不插。 */
export function useDecisionCardRows(input: {
  readonly conversationId: () => string;
  readonly rows: Readonly<Ref<ConversationVisualRow[]>>;
}): DecisionCardRowsController {
  const { cards, ensureCardsForJump } = useConversationDecisionCards(input.conversationId);
  let previousRows: ReadonlyMap<string, ConversationVisualRow> = new Map();
  const rows = computed(() => {
    const nextRows = insertDecisionCardRows({
      rows: input.rows.value, cards: cards.value, conversationId: input.conversationId(), previousRows,
    });
    if (nextRows === input.rows.value) return input.rows.value;
    previousRows = new Map(nextRows.map(row => [row.key, row]));
    return [...nextRows];
  });
  return { rows, ensureCardsForJump };
}
