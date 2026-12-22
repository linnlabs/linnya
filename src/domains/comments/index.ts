export { createDocumentCommentOperations, type DocumentCommentOperations } from './orchestration/createDocumentCommentOperations';
export { createSqliteCommentStore } from './infrastructure/sqlite/createSqliteCommentStore';
export { getDocumentCommentSchemaProviders } from './infrastructure/sqlite/commentSchema';
export { DocumentCommentError } from './definitions/commentError';
export type { DocumentCommentStore, DocumentCommentTransaction, StoredCommentThread } from './definitions/commentStore';
