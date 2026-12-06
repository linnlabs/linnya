export type { BlockExtractionIdentities, BlockExtractionSelection, ExtractedBlocksRetarget, ExtractedBlocksTarget } from './definitions/blockExtraction';
export { readBlockExtractionSelection, suggestExtractedNoteName } from './functions/readBlockExtractionSelection';
export { countExtractedBlockReferences, countSourceReferencesOutsideExtraction, hasExtractionPendingConflict, retargetExtractedBlockReferences } from './functions/extractedBlockReferences';
export { splitBlockExtraction, type BlockExtractionSplit } from './functions/splitBlockExtraction';
