import { computed, type ComputedRef, type Ref } from 'vue';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';
import { insertDecisionCardRows } from '../functions/insertDecisionCardRows';
import { useConversationDecisionCards } from './useConversationDecisionCards';

/** 主时间线接线：折叠投影之后插入决策卡那一行。Subrun 详情不插。 */
export function useDecisionCardRows(input: {
  readonly conversationId: () => string;
  readonly rows: Readonly<Ref<ConversationVisualRow[]>>;
}): ComputedRef<ConversationVisualRow[]> {
  const cards = useConversationDecisionCards(input.conversationId);
  let previousRows: ReadonlyMap<string, ConversationVisualRow> = new Map();
  return computed(() => {
    const rows = insertDecisionCardRows({
      rows: input.rows.value, cards: cards.value, conversationId: input.conversationId(), previousRows,
    });
    if (rows === input.rows.value) return input.rows.value;
    previousRows = new Map(rows.map(row => [row.key, row]));
    return [...rows];
  });
}
