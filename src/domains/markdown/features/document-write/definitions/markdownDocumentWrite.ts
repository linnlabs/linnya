import type { PendingRevision, MarkdownRevisionProposal } from '../../pending-revisions';
import type { MarkdownRevisionBatch, MarkdownRevisionWrite, DocumentVersion } from '../../document-storage';
import type { MarkdownDocJson } from '../../normalization/runtime';
import type { TextCharacterMetrics } from '@app/schemas';
import type { RetainedUserAnnotations } from '../../annotations';

export type MarkdownFileWriteOperation = 'update' | 'insert' | 'delete';

export class MarkdownFileWriteConflictError extends Error {
  readonly code = 'MARKDOWN_FILE_WRITE_CONFLICT';

  constructor() {
    super('Markdown content or source metadata changed while this write was being prepared. No write was committed. Use read_file to reload the current document, then retry.');
    this.name = 'MarkdownFileWriteConflictError';
  }
}

export interface MarkdownFileWriteEdit {
  readonly operation: MarkdownFileWriteOperation;
  readonly blockId: string;
  readonly ref: string;
}

export interface MarkdownFileWriteResult {
  readonly documentId: string;
  readonly edits: MarkdownFileWriteEdit[];
  readonly cancelledCount: number;
  readonly pendingCount: number;
  /** 只有自动接受实际提交的版本才进入本次工具的行动账本与版本事件。 */
  readonly directVersion?: { readonly beforeId: string; readonly afterId: string; readonly number: number };
  /** 提交后完整 current 视图中已接纳的去重来源数，不代表来源已核验。 */
  readonly citationSourceCount: number;
  /** 实际提交后 current 全文（含 pending 与批注）的字符计量。 */
  readonly textMetrics: TextCharacterMetrics;
  readonly currentText: string;
  readonly targetText: string;
  readonly createdAnnotationIds: readonly string[];
  readonly updatedAnnotationIds: readonly string[];
  readonly deletedAnnotationIds: readonly string[];
  /** 目标文本要删除或改动、但因是用户写的而原样保留的批注，不算本次变化。 */
  readonly retainedUserAnnotations: RetainedUserAnnotations;
}

export type MarkdownFilePending = MarkdownRevisionProposal & Pick<PendingRevision, 'source'>;

export interface MarkdownFileRevisionPlan {
  readonly document: MarkdownDocJson;
  readonly targets: readonly { readonly blockId: string; readonly ref: string }[];
  readonly edits: MarkdownFileWriteEdit[];
  readonly clearBlockIds: readonly string[];
  readonly setRevisions: readonly MarkdownRevisionWrite[];
}

export interface MarkdownDocumentWriteStore {
  getDocument(documentId: string): MarkdownDocJson;
  getLatestVersion(documentId: string): DocumentVersion | null;
  getPendingRevisions(documentId: string): MarkdownFilePending[];
  runInTransaction<T>(fn: () => T): T;
  hydratePendingDocumentReferences(content: MarkdownDocJson, metadata: unknown): MarkdownDocJson;
  commitEditorRevisionBatch(params: MarkdownRevisionBatch): {
    readonly documentContent: MarkdownDocJson;
    readonly pendingRevisions: readonly PendingRevision[];
    readonly latestVersion: DocumentVersion | null;
  };
}
