import type { DocumentBacklinkOccurrence, DocumentBacklinkOccurrences } from '@app/schemas';
import type { BacklinkGroupView, BacklinkRowView } from '../definitions/backlinksPanel';

function referenceRow(row: DocumentBacklinkOccurrence): BacklinkRowView {
  return {
    key: `${row.sourceDocumentId}:${row.referenceId ?? 'document'}`,
    sourceTitle: row.sourceTitle,
    sourceNodeType: row.sourceNodeType,
    section: row.section,
    context: row.context,
    referenceCount: row.referenceCount,
    pendingRemoval: row.pendingRemoval,
    // 待接受的引用只在修订里，正文里没有那个节点，只能定位到那一块。
    target: {
      sourceDocumentId: row.sourceDocumentId,
      blockId: row.blockId,
      hit: row.state === 'confirmed' && row.referenceId ? { kind: 'reference', referenceId: row.referenceId } : null,
    },
    mention: null,
  };
}

/** 被引用的总处数：正式与待接受都算（非 Markdown 来源一行可能代表多处）。 */
export function countBacklinkReferences(list: DocumentBacklinkOccurrences): number {
  return list.references.reduce((total, row) => total + row.referenceCount, 0);
}

/** 分成正式引用、待接受、可能提及三组，空组不出现。组内保持 Backend 给的顺序。 */
export function readBacklinkGroups(list: DocumentBacklinkOccurrences): BacklinkGroupView[] {
  const confirmed = list.references.filter(row => row.state === 'confirmed');
  const pending = list.references.filter(row => row.state === 'pending');
  const groups: BacklinkGroupView[] = [];
  if (confirmed.length)
    groups.push({ kind: 'confirmed', count: confirmed.reduce((total, row) => total + row.referenceCount, 0), rows: confirmed.map(referenceRow), sourceTitles: [] });
  if (pending.length)
    groups.push({ kind: 'pending', count: pending.length, rows: pending.map(referenceRow), sourceTitles: [...new Set(pending.map(row => row.sourceTitle))] });
  const phrase = list.mentionPhrase;
  if (list.mentions.length && phrase)
    groups.push({
      kind: 'mentions',
      count: list.mentions.length,
      sourceTitles: [],
      rows: list.mentions.map(mention => ({
        key: `${mention.sourceDocumentId}:${mention.blockId}:${mention.ordinal}`,
        sourceTitle: mention.sourceTitle,
        sourceNodeType: mention.sourceNodeType,
        section: mention.section,
        context: mention.context,
        referenceCount: 1,
        pendingRemoval: false,
        target: { sourceDocumentId: mention.sourceDocumentId, blockId: mention.blockId, hit: { kind: 'mention', phrase, ordinal: mention.ordinal } },
        mention,
      })),
    });
  return groups;
}
