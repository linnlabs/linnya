export * from './persistence';
export type { MarkdownPendingRevisionLike } from './definitions/pendingRevisionView';
export {
  normalizeToolPendingIntent,
  type NormalizedToolPendingIntent,
} from './functions/normalizeToolPendingIntent';
export { parsePendingMetadata } from './functions/pendingRevisionApplyRules';
export { pendingListAttributes } from './functions/pendingListAttributes';
export { buildMarkdownPreviewBlocks } from './functions/markdownPreviewBlocks';
export {
  extractPendingCitationHydration,
  extractPendingCitationLinkHydration,
} from './functions/admitPendingCitationHydration';
export {
  insertPendingRootBlock,
  removePendingRootBlock,
} from './functions/pendingRootBlockMutations';
export { PendingRevisionApplyService } from './orchestration/pendingRevisionApplyService';
export { isMarkdownRevisionExpectationCurrent } from './functions/assertMarkdownRevisionExpectation';
export { importPendingMarkdownRootBlock } from './orchestration/importPendingMarkdownRootBlock';
export type { MarkdownImporter, MarkdownRevisionProposal } from './definitions/pendingRevisionApply';

export { projectMarkdownEditorPendingRevisions } from './functions/projectMarkdownEditorPendingRevisions';
export { resolvePendingOperation } from './functions/pendingRevisionApplyRules';

export { preparePendingReplacements } from './orchestration/preparePendingReplacements';
export { applyAcceptedPendingsToDocument } from './functions/pendingRevisionApplyRules';
