import { describe, expect, it } from 'vitest';

import {
  DEFAULT_TEXT_DIFF_MAX_INPUT_BYTES,
  DEFAULT_TEXT_DIFF_MAX_INPUT_LINES,
  TextDiffError,
  computeUnifiedLineDiff,
} from '../index.js';

describe('computeUnifiedLineDiff', () => {
  it('distinguishes EOF trailing newline absence vs presence symmetrically', () => {
    const withoutToWith = computeUnifiedLineDiff('x', 'x\n');
    expect(withoutToWith.changed).toBe(true);
    expect(withoutToWith.fromTrailingNewline).toBe(false);
    expect(withoutToWith.toTrailingNewline).toBe(true);
    expect(withoutToWith.addedLines).toBe(1);
    expect(withoutToWith.removedLines).toBe(1);
    expect(withoutToWith.hunkCount).toBe(1);
    expect(withoutToWith.unifiedDiff).toBe([
      '--- before',
      '+++ after',
      '@@ -1,1 +1,1 @@',
      '-x',
      '\\ No newline at end of file',
      '+x',
      '',
    ].join('\n'));

    const withToWithout = computeUnifiedLineDiff('x\n', 'x');
    expect(withToWithout.changed).toBe(true);
    expect(withToWithout.fromTrailingNewline).toBe(true);
    expect(withToWithout.toTrailingNewline).toBe(false);
    expect(withToWithout.unifiedDiff).not.toBe(withoutToWith.unifiedDiff);
    expect(withToWithout.unifiedDiff).toBe([
      '--- before',
      '+++ after',
      '@@ -1,1 +1,1 @@',
      '-x',
      '+x',
      '\\ No newline at end of file',
      '',
    ].join('\n'));
  });

  it('returns changed=false and empty diff when texts match with or without trailing newline', () => {
    for (const sample of ['', 'single-line', 'a\nb\n', 'a\nb']) {
      const result = computeUnifiedLineDiff(sample, sample);
      expect(result.changed).toBe(false);
      expect(result.unifiedDiff).toBe('');
      expect(result.hunkCount).toBe(0);
      expect(result.addedLines).toBe(0);
      expect(result.removedLines).toBe(0);
    }
  });

  it('normalizes CRLF/CR under normalize policy and exposes differences under preserve policy', () => {
    const crlf = 'alpha\r\nbeta\r\n';
    const lf = 'alpha\nbeta\n';

    const normalized = computeUnifiedLineDiff(crlf, lf, { lineEndingPolicy: 'normalize' });
    expect(normalized.changed).toBe(false);
    expect(normalized.unifiedDiff).toBe('');
    expect(normalized.lineEndingChanged).toBe(true);
    expect(normalized.normalizedLineEndings).toBe(true);

    const preserved = computeUnifiedLineDiff(crlf, lf, { lineEndingPolicy: 'preserve' });
    expect(preserved.changed).toBe(true);
    expect(preserved.lineEndingChanged).toBe(true);
    expect(preserved.normalizedLineEndings).toBe(false);
    expect(preserved.addedLines).toBe(2);
    expect(preserved.removedLines).toBe(2);
    expect(preserved.unifiedDiff).toContain('-alpha\r');
    expect(preserved.unifiedDiff).toContain('+alpha');
  });

  it('handles empty-to-nonempty, contextLines, and multi-hunk grouping', () => {
    const emptyToText = computeUnifiedLineDiff('', 'first\nsecond\n');
    expect(emptyToText.fromLines).toBe(0);
    expect(emptyToText.toLines).toBe(2);
    expect(emptyToText.unifiedDiff).toContain('@@ -0,0 +1,2 @@');

    const baseLines = Array.from({ length: 12 }, (_, i) => `line-${i + 1}`);
    const nextLines = [...baseLines];
    nextLines[1] = 'line-2-edited';
    nextLines[10] = 'line-11-edited';
    const zeroCtx = computeUnifiedLineDiff(`${baseLines.join('\n')}\n`, `${nextLines.join('\n')}\n`, {
      contextLines: 0,
      fromLabel: 'v1',
      toLabel: 'v2',
    });
    expect(zeroCtx.hunkCount).toBe(2);
    expect(zeroCtx.unifiedDiff).toContain('--- v1\n+++ v2\n');

    const wideCtx = computeUnifiedLineDiff(`${baseLines.join('\n')}\n`, `${nextLines.join('\n')}\n`, {
      contextLines: 5,
    });
    expect(wideCtx.hunkCount).toBe(1);
  });

  it('enforces maxInputBytes, maxLines, and timeout budget deterministically', () => {
    expect(DEFAULT_TEXT_DIFF_MAX_INPUT_BYTES).toBe(2 * 1024 * 1024);
    expect(DEFAULT_TEXT_DIFF_MAX_INPUT_LINES).toBe(40_000);

    try {
      computeUnifiedLineDiff('abcdef', 'abc', { limits: { maxInputBytes: 4 } });
      expect.unreachable('should fail byte limit');
    } catch (error) {
      expect(error).toBeInstanceOf(TextDiffError);
      expect((error as TextDiffError).code).toBe('input_too_large');
    }

    try {
      computeUnifiedLineDiff('1\n2\n3\n4\n', '1\n2\n', { limits: { maxLines: 3 } });
      expect.unreachable('should fail line limit');
    } catch (error) {
      expect(error).toBeInstanceOf(TextDiffError);
      expect((error as TextDiffError).code).toBe('too_many_lines');
    }

    const left = Array.from({ length: 2000 }, (_, i) => `L-${i}-alpha-${i % 17}`).join('\n');
    const right = Array.from({ length: 2000 }, (_, i) => `R-${2000 - i}-beta-${i % 19}`).join('\n');
    try {
      computeUnifiedLineDiff(left, right, { limits: { timeoutSeconds: 0.00001 } });
      expect.unreachable('should fail timeout limit');
    } catch (error) {
      expect(error).toBeInstanceOf(TextDiffError);
      expect((error as TextDiffError).code).toBe('diff_timeout');
    }
  });
});
