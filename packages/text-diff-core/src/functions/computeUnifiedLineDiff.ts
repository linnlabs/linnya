import DiffMatchPatch from 'diff-match-patch';

import {
  DEFAULT_TEXT_DIFF_MAX_INPUT_BYTES,
  DEFAULT_TEXT_DIFF_MAX_INPUT_LINES,
  DEFAULT_TEXT_DIFF_TIMEOUT_SECONDS,
  TextDiffError,
  type LineEndingPolicy,
  type TextDiffLimits,
  type UnifiedLineDiffOptions,
  type UnifiedLineDiffResult,
} from '../definitions/textDiff.js';

interface DiffLine {
  readonly kind: ' ' | '+' | '-';
  readonly text: string;
  readonly noNewlineAtEof: boolean;
}

const utf8Encoder = new TextEncoder();

function resolveLimits(partial?: Partial<TextDiffLimits>): TextDiffLimits {
  const maxInputBytes = partial?.maxInputBytes ?? DEFAULT_TEXT_DIFF_MAX_INPUT_BYTES;
  const maxLines = partial?.maxLines ?? DEFAULT_TEXT_DIFF_MAX_INPUT_LINES;
  const timeoutSeconds = partial?.timeoutSeconds ?? DEFAULT_TEXT_DIFF_TIMEOUT_SECONDS;
  if (!Number.isInteger(maxInputBytes) || maxInputBytes < 0) {
    throw new RangeError('maxInputBytes must be a non-negative integer.');
  }
  if (!Number.isInteger(maxLines) || maxLines < 0) {
    throw new RangeError('maxLines must be a non-negative integer.');
  }
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0) {
    throw new RangeError('timeoutSeconds must be a positive finite number.');
  }
  return { maxInputBytes, maxLines, timeoutSeconds };
}

function lineEndingStyle(text: string): string {
  const hasCrlf = text.includes('\r\n');
  const withoutCrlf = text.replace(/\r\n/g, '');
  const hasLf = withoutCrlf.includes('\n');
  const hasCr = withoutCrlf.includes('\r');
  return [hasCrlf ? 'crlf' : '', hasLf ? 'lf' : '', hasCr ? 'cr' : ''].filter(Boolean).join('+') || 'none';
}

function countLines(text: string): number {
  if (text.length === 0) return 0;
  const parts = text.split('\n');
  return text.endsWith('\n') ? parts.length - 1 : parts.length;
}

/**
 * 预处理两版文本的换行与预算：
 * - normalize: 统一 `\r\n` / `\r` 为 `\n`；
 * - preserve: 仅将孤立 `\r` 规范前保留行尾 `\r`（`\r\n` 切成以 `\r` 结尾的行），让 CRLF 与 LF 差异可见。
 */
function prepareText(text: string, policy: LineEndingPolicy): string {
  if (policy === 'normalize') return text.replace(/\r\n?/g, '\n');
  return text.replace(/\r(?!\n)/g, '\r\n');
}

function parseDiffChunkLines(diff: readonly [number, string]): DiffLine[] {
  const [operation, chunk] = diff;
  if (chunk.length === 0) return [];
  const kind: DiffLine['kind'] = operation === DiffMatchPatch.DIFF_INSERT
    ? '+'
    : operation === DiffMatchPatch.DIFF_DELETE
      ? '-'
      : ' ';
  const endsWithNewline = chunk.endsWith('\n');
  const parts = chunk.split('\n');
  if (endsWithNewline) parts.pop();
  return parts.map((text, index) => ({
    kind,
    text,
    noNewlineAtEof: !endsWithNewline && index === parts.length - 1,
  }));
}

function groupHunks(changed: readonly number[], lineCount: number, context: number): [number, number][] {
  const hunks: [number, number][] = [];
  for (const index of changed) {
    const start = Math.max(0, index - context);
    const end = Math.min(lineCount - 1, index + context);
    const last = hunks[hunks.length - 1];
    if (last && start <= last[1] + 1) last[1] = end;
    else hunks.push([start, end]);
  }
  return hunks;
}

/**
 * 计算标准 GNU Unified Line Diff，精确区分末尾换行、CRLF 策略并受输入规模与超时保护。
 */
export function computeUnifiedLineDiff(
  from: string,
  to: string,
  options: UnifiedLineDiffOptions = {},
): UnifiedLineDiffResult {
  const contextLines = options.contextLines ?? 3;
  if (!Number.isInteger(contextLines) || contextLines < 0) {
    throw new RangeError('contextLines must be a non-negative integer.');
  }
  const lineEndingPolicy: LineEndingPolicy = options.lineEndingPolicy ?? 'normalize';
  const limits = resolveLimits(options.limits);
  const fromLabel = options.fromLabel ?? 'before';
  const toLabel = options.toLabel ?? 'after';

  const fromBytes = utf8Encoder.encode(from).byteLength;
  const toBytes = utf8Encoder.encode(to).byteLength;
  if (fromBytes > limits.maxInputBytes || toBytes > limits.maxInputBytes) {
    throw new TextDiffError(
      'input_too_large',
      `Input exceeds the ${limits.maxInputBytes}-byte diff limit (from=${fromBytes}, to=${toBytes}).`,
    );
  }

  const lineEndingChanged = lineEndingStyle(from) !== lineEndingStyle(to);
  const hasCarriageReturn = from.includes('\r') || to.includes('\r');
  const normalizedLineEndings = lineEndingPolicy === 'normalize' && hasCarriageReturn;
  const preparedFrom = prepareText(from, lineEndingPolicy);
  const preparedTo = prepareText(to, lineEndingPolicy);

  const fromTrailingNewline = preparedFrom.endsWith('\n');
  const toTrailingNewline = preparedTo.endsWith('\n');
  const fromLineCount = countLines(preparedFrom);
  const toLineCount = countLines(preparedTo);
  if (fromLineCount > limits.maxLines || toLineCount > limits.maxLines) {
    throw new TextDiffError(
      'too_many_lines',
      `Input exceeds the ${limits.maxLines}-line diff limit (from=${fromLineCount}, to=${toLineCount}).`,
    );
  }

  if (preparedFrom === preparedTo) {
    return {
      changed: false,
      unifiedDiff: '',
      addedLines: 0,
      removedLines: 0,
      hunkCount: 0,
      lineEndingChanged,
      fromTrailingNewline,
      toTrailingNewline,
      fromLines: fromLineCount,
      toLines: toLineCount,
      normalizedLineEndings,
    };
  }

  const dmp = new DiffMatchPatch();
  dmp.Diff_Timeout = limits.timeoutSeconds;
  const startedAt = performance.now();
  const encoded = dmp.diff_linesToChars_(preparedFrom, preparedTo);
  const diffs = dmp.diff_main(encoded.chars1, encoded.chars2, false);
  const elapsedMs = performance.now() - startedAt;
  if (elapsedMs > limits.timeoutSeconds * 1000) {
    throw new TextDiffError(
      'diff_timeout',
      `Line diff exceeded the ${limits.timeoutSeconds}s time budget (${Math.round(elapsedMs)}ms).`,
    );
  }
  dmp.diff_charsToLines_(diffs, encoded.lineArray);

  const lines = diffs.flatMap(parseDiffChunkLines);
  const changedIndexes = lines.flatMap((line, index) => (line.kind === ' ' ? [] : [index]));
  if (changedIndexes.length === 0) {
    return {
      changed: false,
      unifiedDiff: '',
      addedLines: 0,
      removedLines: 0,
      hunkCount: 0,
      lineEndingChanged,
      fromTrailingNewline,
      toTrailingNewline,
      fromLines: fromLineCount,
      toLines: toLineCount,
      normalizedLineEndings,
    };
  }

  const hunks = groupHunks(changedIndexes, lines.length, contextLines);
  const output = [`--- ${fromLabel}`, `+++ ${toLabel}`];
  const oldNumbers: number[] = [];
  const newNumbers: number[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const line of lines) {
    oldNumbers.push(oldLine);
    newNumbers.push(newLine);
    if (line.kind !== '+') oldLine += 1;
    if (line.kind !== '-') newLine += 1;
  }

  for (const [start, end] of hunks) {
    const body = lines.slice(start, end + 1);
    const oldCount = body.filter(line => line.kind !== '+').length;
    const newCount = body.filter(line => line.kind !== '-').length;
    const oldStart = oldCount === 0 ? oldNumbers[start] - 1 : oldNumbers[start];
    const newStart = newCount === 0 ? newNumbers[start] - 1 : newNumbers[start];
    output.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const line of body) {
      output.push(`${line.kind}${line.text}`);
      if (line.noNewlineAtEof) {
        output.push('\\ No newline at end of file');
      }
    }
  }

  return {
    changed: true,
    unifiedDiff: `${output.join('\n')}\n`,
    addedLines: lines.filter(line => line.kind === '+').length,
    removedLines: lines.filter(line => line.kind === '-').length,
    hunkCount: hunks.length,
    lineEndingChanged,
    fromTrailingNewline,
    toTrailingNewline,
    fromLines: fromLineCount,
    toLines: toLineCount,
    normalizedLineEndings,
  };
}
