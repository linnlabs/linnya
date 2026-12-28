export {
  createDocumentCommentOperations,
  type DocumentCommentLocateOutcome,
  type DocumentCommentOperations,
} from './orchestration/createDocumentCommentOperations';
export { createSqliteCommentStore } from './infrastructure/sqlite/createSqliteCommentStore';
export { openDocumentCommentTable, type DocumentCommentTable } from './infrastructure/sqlite/documentCommentTable';
export { getDocumentCommentSchemaProviders } from './infrastructure/sqlite/commentSchema';
export { DocumentCommentError } from './definitions/commentError';
export { canDeleteReply, canDeleteThread, canEditComment } from './functions/commentPermissions';
export {
  resolveCommentQuoteText,
  type DocumentCommentQuoteTextResolution,
} from './functions/resolveCommentQuoteText';
export { describeCommentAnchor, describeCommentLabel } from './functions/describeCommentThread';
export type { DocumentCommentStore, DocumentCommentTransaction, StoredCommentThread } from './definitions/commentStore';
