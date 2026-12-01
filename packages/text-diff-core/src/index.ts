export {
  DEFAULT_TEXT_DIFF_MAX_INPUT_BYTES,
  DEFAULT_TEXT_DIFF_MAX_INPUT_LINES,
  DEFAULT_TEXT_DIFF_TIMEOUT_SECONDS,
  TextDiffError,
  type LineEndingPolicy,
  type PlainTextDiffOperation,
  type PlainTextDiffOptions,
  type PlainTextDiffSegment,
  type TextDiffErrorCode,
  type TextDiffLimits,
  type TextDiffStats,
  type UnifiedLineDiffOptions,
  type UnifiedLineDiffResult,
} from './definitions/textDiff.js';
export { computeUnifiedLineDiff } from './functions/computeUnifiedLineDiff.js';
export { computePlainTextDiff, computeDiffStats } from './functions/computePlainTextDiff.js';
