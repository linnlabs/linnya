import type { FlattenedMarkdownBlock } from '../../../shared';
import type { PendingRevisionOperation } from '../../pending-revisions';

export interface MarkdownBlockWriteCandidate {
  readonly block: FlattenedMarkdownBlock;
  readonly current: FlattenedMarkdownBlock;
  readonly pendingOperation: PendingRevisionOperation | undefined;
}

export type MarkdownBlockWriteStep =
  | { readonly kind: 'retain'; readonly candidate: MarkdownBlockWriteCandidate; readonly markdown: string; readonly targetIndex: number }
  | { readonly kind: 'update'; readonly candidate: MarkdownBlockWriteCandidate; readonly markdown: string; readonly targetIndex: number }
  | { readonly kind: 'cancel'; readonly candidate: MarkdownBlockWriteCandidate }
  | { readonly kind: 'delete'; readonly candidate: MarkdownBlockWriteCandidate }
  | { readonly kind: 'insert'; readonly markdown: string; readonly targetIndex: number };
