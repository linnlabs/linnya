export {
  createDocumentCommentOperations,
  type DocumentCommentCreateFromTextInput,
  type DocumentCommentCreateOutcome,
  type DocumentCommentOperations,
} from './orchestration/createDocumentCommentOperations';
export { createSqliteCommentStore } from './infrastructure/sqlite/createSqliteCommentStore';
export { getDocumentCommentSchemaProviders } from './infrastructure/sqlite/commentSchema';
export { sortPlacedCommentThreads, type PlacedCommentThread } from './functions/arrangeCommentThreads';
export { DocumentCommentError } from './definitions/commentError';
export {
  resolveCommentQuoteText,
  type DocumentCommentQuoteTextResolution,
} from './functions/resolveCommentQuoteText';
export type { DocumentCommentStore, DocumentCommentTransaction, StoredCommentThread } from './definitions/commentStore';
