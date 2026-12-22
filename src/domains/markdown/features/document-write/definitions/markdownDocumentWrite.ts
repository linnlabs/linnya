import type { PendingRevision, PendingRevisionMetadata } from '../../pending-revisions';
import type { DocumentVersion } from '../../document-storage';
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

export type MarkdownToolPendingBatchOperation =
  | {
      readonly kind: 'insert';
      readonly blockId: string;
      readonly anchorBlockId: string | null;
      readonly newMarkdown: string;
      readonly source?: 'ai' | 'user' | 'tool';
      readonly meta?: PendingRevisionMetadata;
    }
  | {
      readonly kind: 'set';
      readonly blockId: string;
      readonly newMarkdown: string;
      readonly source?: 'ai' | 'user' | 'tool';
      readonly meta?: PendingRevisionMetadata;
    }
  | {
      readonly kind: 'clear';
      readonly blockId: string;
    };

export type MarkdownToolPendingBatchOutcome =
  | { readonly kind: 'applied' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'cleared'; readonly removed: number };

export interface MarkdownDocumentWriteStore {
  getDocument(documentId: string): MarkdownDocJson;
  getLatestVersion(documentId: string): DocumentVersion | null;
  updateDocument(documentId: string, content: MarkdownDocJson): DocumentVersion;
  getPendingRevisions(documentId: string): PendingRevision[];
  getEditorSnapshot(documentId: string): {
    readonly content: MarkdownDocJson;
    readonly versionNumber: number;
    readonly pendings: PendingRevision[];
  };
  runInTransaction<T>(fn: () => T): T;
  insertEmptyBlockAfter(documentId: string, anchorBlockId: string | null, newBlockId: string): void;
  clearPendingRevision(documentId: string, blockId: string): number;
  setPendingRevisionForToolIntent(params: {
    readonly documentId: string;
    readonly blockId: string;
    readonly newMarkdown: string;
    readonly source?: 'ai' | 'user' | 'tool';
    readonly meta?: PendingRevisionMetadata;
  }): { readonly cancelled: boolean };
  /**
   * 批写入口：在同一 SQLite 事务中合并全部占位块结构变更（最多写 1 条文档版本），
   * 批量写入/撤销待审修订，并在事务末尾执行一次引用与图片归属对账。
   */
  applyToolPendingBatch?(params: {
    readonly documentId: string;
    readonly operations: readonly MarkdownToolPendingBatchOperation[];
  }): readonly MarkdownToolPendingBatchOutcome[];
}
