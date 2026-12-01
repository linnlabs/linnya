import DiffMatchPatch from 'diff-match-patch';

import {
  DEFAULT_TEXT_DIFF_TIMEOUT_SECONDS,
  type PlainTextDiffOperation,
  type PlainTextDiffOptions,
  type PlainTextDiffSegment,
  type TextDiffStats,
} from '../definitions/textDiff.js';

function pushDiffSegment(
  segments: PlainTextDiffSegment[],
  type: PlainTextDiffOperation,
  text: string,
): void {
  if (text.length === 0) return;
  const last = segments[segments.length - 1];
  if (last && last.type === type) {
    segments[segments.length - 1] = { type, text: last.text + text };
    return;
  }
  segments.push({ type, text });
}

function computeSimpleInsertDeleteDiff(
  originalText: string,
  newText: string,
): PlainTextDiffSegment[] | null {
  if (originalText === newText) {
    return originalText.length > 0 ? [{ type: 'equal', text: originalText }] : [];
  }
  if (originalText.length === 0) {
    return [{ type: 'insert', text: newText }];
  }
  if (newText.length === 0) {
    return [{ type: 'delete', text: originalText }];
  }

  let prefixLength = 0;
  const maxPrefixLength = Math.min(originalText.length, newText.length);
  while (prefixLength < maxPrefixLength && originalText[prefixLength] === newText[prefixLength]) {
    prefixLength += 1;
  }

  let suffixLength = 0;
  const maxSuffixLength = maxPrefixLength - prefixLength;
  while (
    suffixLength < maxSuffixLength
    && originalText[originalText.length - 1 - suffixLength]
      === newText[newText.length - 1 - suffixLength]
  ) {
    suffixLength += 1;
  }

  const originalMiddle = originalText.slice(prefixLength, originalText.length - suffixLength);
  const newMiddle = newText.slice(prefixLength, newText.length - suffixLength);
  if (originalMiddle.length > 0 && newMiddle.length > 0) {
    return null;
  }

  const segments: PlainTextDiffSegment[] = [];
  pushDiffSegment(segments, 'equal', originalText.slice(0, prefixLength));
  pushDiffSegment(segments, originalMiddle.length > 0 ? 'delete' : 'insert', originalMiddle || newMiddle);
  pushDiffSegment(segments, 'equal', originalText.slice(originalText.length - suffixLength));
  return segments;
}

function mapOperation(operation: number): PlainTextDiffOperation {
  if (operation === DiffMatchPatch.DIFF_DELETE) return 'delete';
  if (operation === DiffMatchPatch.DIFF_INSERT) return 'insert';
  return 'equal';
}

/**
 * 计算两段纯文本的字符级 Diff 片段列表（保留纯插入/删除 O(N) fast-path 与 efficiency cleanup）。
 */
export function computePlainTextDiff(
  originalText: string,
  newText: string,
  options: PlainTextDiffOptions = {},
): PlainTextDiffSegment[] {
  const simpleFastPath = options.simpleFastPath ?? true;
  if (simpleFastPath) {
    const fastPath = computeSimpleInsertDeleteDiff(originalText, newText);
    if (fastPath) return fastPath;
  }

  const dmp = new DiffMatchPatch();
  dmp.Diff_Timeout = options.timeoutSeconds ?? DEFAULT_TEXT_DIFF_TIMEOUT_SECONDS;
  const diffs = dmp.diff_main(originalText, newText);
  if (options.efficiencyCleanup ?? true) {
    dmp.diff_cleanupEfficiency(diffs);
  }
  return diffs.map(([operation, text]) => ({
    type: mapOperation(operation),
    text,
  }));
}

/** 汇总字符级 Diff 的插入与删除数量及字符数统计。 */
export function computeDiffStats(segments: readonly PlainTextDiffSegment[]): TextDiffStats {
  let insertCount = 0;
  let deleteCount = 0;
  let insertChars = 0;
  let deleteChars = 0;

  for (const segment of segments) {
    if (segment.type === 'insert') {
      insertCount += 1;
      insertChars += segment.text.length;
    } else if (segment.type === 'delete') {
      deleteCount += 1;
      deleteChars += segment.text.length;
    }
  }

  return {
    insertCount,
    deleteCount,
    insertChars,
    deleteChars,
  };
}
