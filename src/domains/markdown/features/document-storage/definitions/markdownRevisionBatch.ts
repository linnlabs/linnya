import type { MarkdownDocJson } from '../../normalization/runtime';
import type { PendingRevision, PendingRevisionMetadata } from '../../pending-revisions/persistence';

export interface MarkdownRevisionWrite {
  readonly blockId: string;
  readonly newMarkdown: string;
  readonly source: PendingRevision['source'];
  readonly meta?: PendingRevisionMetadata;
}

/** 文件工具和编辑器都按最终正文与修订差集提交。只有编辑器本地输入会提升插入占位块。 */
export interface MarkdownRevisionBatch {
  readonly documentId: string;
  readonly updatedDocument?: MarkdownDocJson;
  readonly currentDocument?: MarkdownDocJson;
  readonly clearBlockIds?: readonly string[];
  readonly setRevisions?: readonly MarkdownRevisionWrite[];
  readonly resolvePromotedInserts?: (
    committedDoc: MarkdownDocJson,
    remainingPendings: readonly PendingRevision[],
  ) => readonly MarkdownRevisionWrite[];
}
