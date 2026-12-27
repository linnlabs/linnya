import type {
  ConversationReferenceCandidate,
  ConversationReferenceProviderContribution,
} from '@linnya/plugin-host-contract/renderer';
import type { UserAgentEntry } from '../../user-agents';

export interface ConversationReferenceSuggestionItem {
  readonly key: string;
  readonly provider: ConversationReferenceProviderContribution;
  readonly candidate: ConversationReferenceCandidate;
}

export interface ConversationAgentMentionItem {
  readonly kind: 'agent';
  readonly key: string;
  readonly agent: UserAgentEntry;
  /** 右侧灰字说明；有关键词且不属于当前项目时为项目名，否则为 Agent 说明；子菜单里为空。 */
  readonly rightText: string;
}

export interface ConversationDocumentMentionItem {
  readonly kind: 'document';
  readonly key: string;
  readonly reference: ConversationReferenceSuggestionItem;
}

export type ConversationMentionEntry =
  | ConversationAgentMentionItem
  | ConversationDocumentMentionItem;

export type ConversationMentionMenuNode =
  | { readonly rowKind: 'group'; readonly label: string }
  | { readonly rowKind: 'separator' }
  | { readonly rowKind: 'item'; readonly item: ConversationMentionEntry }
  | {
      readonly rowKind: 'submenu';
      readonly key: string;
      readonly label: string;
      readonly children: readonly ConversationMentionMenuNode[];
    };

export function findMentionEntryInNodes(
  nodes: readonly ConversationMentionMenuNode[],
  key: string,
): ConversationMentionEntry | null {
  for (const node of nodes) {
    if (node.rowKind === 'item' && node.item.key === key) return node.item;
    if (node.rowKind === 'submenu') {
      const found = findMentionEntryInNodes(node.children, key);
      if (found) return found;
    }
  }
  return null;
}
