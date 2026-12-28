import {
  createMarkdownAnnotation,
  type DocumentCommentQuote,
  type MarkdownAnnotation,
  type MarkdownAnnotationMeta,
} from '@app/schemas';
import { generateEditorAnnotationId } from '../../../../../shared/utils/idUtils';
import {
  assertExpectedMarkdownDocumentVersion,
  type DocumentVersion,
} from '../../document-storage';
import type { MarkdownDocJson } from '../../normalization/runtime';
import {
  applyMarkdownAnnotationMutations,
  type MarkdownAnnotationDeletion,
  type MarkdownAnnotationUpdate,
} from '../functions/applyMarkdownAnnotationMutations';
import type { MarkdownAnnotationInsertion } from '../functions/appendMarkdownAnnotations';

export interface MarkdownAnnotationCreationDraft {
  readonly blockId: string;
  readonly content: string;
  readonly quote?: DocumentCommentQuote;
}

export interface MarkdownAnnotationMutationStore {
  getDocument(documentId: string): MarkdownDocJson;
  getLatestVersion(documentId: string): DocumentVersion | null;
  updateDocument(documentId: string, content: MarkdownDocJson): DocumentVersion;
  runInTransaction<T>(fn: () => T): T;
}

export interface CreatedMarkdownAnnotation extends MarkdownAnnotationCreationDraft {
  readonly annotation: MarkdownAnnotation;
}

export interface ApplyMarkdownAnnotationChangesResult {
  readonly documentId: string;
  readonly version: DocumentVersion | null;
  readonly created: readonly CreatedMarkdownAnnotation[];
  readonly updated: readonly MarkdownAnnotationUpdate[];
  readonly deleted: readonly MarkdownAnnotationDeletion[];
}

/**
 * 提交带作者和编号的评论，整批变化只提交一个文档版本；没有变化时不产生版本，返回 null。
 *
 * 只收已经建好的批注：文件写入与审阅由下面的入口统一编号和作者；评论操作自带编号，
 * 每条回复的作者各不相同，所以直接调用这里。
 */
export function commitMarkdownAnnotationChanges(params: {
  readonly store: MarkdownAnnotationMutationStore;
  readonly documentId: string;
  readonly insertions: readonly MarkdownAnnotationInsertion[];
  readonly updates: readonly MarkdownAnnotationUpdate[];
  readonly deletions: readonly MarkdownAnnotationDeletion[];
}): DocumentVersion | null {
  const { store, documentId, insertions, updates, deletions } = params;
  if (insertions.length === 0 && updates.length === 0 && deletions.length === 0) return null;
  return store.runInTransaction(() => store.updateDocument(documentId, applyMarkdownAnnotationMutations({
    document: store.getDocument(documentId), insertions, updates, deletions,
  })));
}

interface MarkdownAnnotationChanges {
  readonly creations: readonly MarkdownAnnotationCreationDraft[];
  readonly updates: readonly MarkdownAnnotationUpdate[];
  readonly deletions: readonly MarkdownAnnotationDeletion[];
  readonly author: string;
  readonly meta: MarkdownAnnotationMeta;
  readonly createId?: () => string;
  readonly now?: () => string;
}

/** 先在目标正文上物化批注，文件工具可以将批注与正文合并为同一个历史版本。 */
export function prepareMarkdownAnnotationChanges(document: MarkdownDocJson, params: MarkdownAnnotationChanges) {
  const timestamp = (params.now ?? (() => new Date().toISOString()))();
  const createId = params.createId ?? generateEditorAnnotationId;
  const created = params.creations.map(draft => ({
    ...draft,
    annotation: createMarkdownAnnotation({
      id: createId(),
      content: draft.content,
      author: params.author,
      timestamp,
      meta: params.meta,
      ...(draft.quote ? { quote: draft.quote } : {}),
    }),
  }));
  const updatedDocument = applyMarkdownAnnotationMutations({
    document,
    insertions: created,
    updates: params.updates,
    deletions: params.deletions,
  });
  return { document: updatedDocument, created, updated: params.updates, deleted: params.deletions };
}

/** Annotation 增删改的后端统一入口；整批变化只提交一个文档版本。 */
export function applyMarkdownAnnotationChanges(params: MarkdownAnnotationChanges & {
  readonly store: MarkdownAnnotationMutationStore;
  readonly documentId: string;
  readonly expectedDocumentVersion?: number;
}): ApplyMarkdownAnnotationChangesResult {
  return params.store.runInTransaction(() => {
    const latestVersion = params.store.getLatestVersion(params.documentId);
    if (!latestVersion) throw new Error(`文档不存在: ${params.documentId}`);
    if (params.expectedDocumentVersion !== undefined) {
      assertExpectedMarkdownDocumentVersion({
        expected: params.expectedDocumentVersion,
        actual: latestVersion.version_number,
      });
    }

    const hasChanges = params.creations.length > 0
      || params.updates.length > 0
      || params.deletions.length > 0;
    if (!hasChanges) {
      return {
        documentId: params.documentId,
        version: null,
        created: [],
        updated: [],
        deleted: [],
      };
    }

    const prepared = prepareMarkdownAnnotationChanges(params.store.getDocument(params.documentId), params);
    const version = params.store.updateDocument(params.documentId, prepared.document);

    return {
      documentId: params.documentId,
      version,
      created: prepared.created,
      updated: prepared.updated,
      deleted: prepared.deleted,
    };
  });
}
