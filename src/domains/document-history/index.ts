export { selectDocumentHistory } from './functions/selectDocumentHistory';
export { planDocumentVersionRetention } from './functions/planDocumentVersionRetention';
export type { DocumentHistorySelection, DocumentVersionRetentionPlan } from './definitions/versionSelection';
export { createDocumentHistoryOperations } from './orchestration/createDocumentHistoryOperations';
export { DocumentHistoryError } from './definitions/documentHistoryError';
export { DocumentVersionDiffError } from './definitions/documentVersionDiffError';
export { resolveDocumentDiffVersionPair } from './functions/resolveDocumentDiffVersionPair';
export { formatInlineUnifiedDiff } from './functions/formatInlineUnifiedDiff';
export {
  createDocumentVersionDiffOperations,
  type DocumentDiffTargetNode,
  type PreparedDocumentVersionDiffResult,
} from './orchestration/createDocumentVersionDiffOperations';
