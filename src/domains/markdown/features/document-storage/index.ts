export {
  MarkdownDocumentService,
} from './infrastructure/sqlite/markdownDocumentService';
export { applyEditorRootEdits } from './functions/prepareDocumentVersion';
export { listMarkdownVersions } from './infrastructure/sqlite/markdownDocumentVersionRepository';
export { MarkdownDocumentVersionReader } from './infrastructure/sqlite/markdownDocumentVersionReader';
export type { MarkdownRevisionBatch, MarkdownRevisionWrite } from './definitions/markdownRevisionBatch';
export type { MarkdownDocumentVersion as DocumentVersion } from './definitions/documentVersion';
export {
  MarkdownDocumentContentError,
  type MarkdownDocumentContentFailure,
} from './definitions/markdownDocumentContentError';
export { MarkdownDocumentNotFoundError } from './definitions/markdownDocumentNotFoundError';
export { assertExpectedMarkdownDocumentVersion } from './functions/assertExpectedMarkdownDocumentVersion';
export {
  MarkdownOrphanBlockDataCleaner,
  type OrphanCleanupResult,
} from './infrastructure/sqlite/markdownOrphanBlockDataCleaner';
