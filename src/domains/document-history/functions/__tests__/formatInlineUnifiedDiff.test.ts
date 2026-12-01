import { describe, expect, it } from 'vitest';
import { formatInlineUnifiedDiff } from '../formatInlineUnifiedDiff';

describe('formatInlineUnifiedDiff', () => {
  it('returns complete text untruncated when within byte budget', () => {
    const text = '--- a\n+++ b\n@@ -1,1 +1,1 @@\n-old\n+new\n';
    expect(formatInlineUnifiedDiff(text, 1024)).toEqual({
      mode: 'inline',
      inlineText: text,
      truncated: false,
      totalBytes: Buffer.byteLength(text, 'utf8'),
      displayedBytes: Buffer.byteLength(text, 'utf8'),
    });
  });

  it('truncates only on complete UTF-8 line boundaries without splitting CJK lines', () => {
    const line1 = '--- before\n';
    const line2 = '+++ after\n';
    const line3 = '+中文内容不能被从中间劈开\n';
    const text = `${line1}${line2}${line3}`;
    const budget = Buffer.byteLength(line1 + line2, 'utf8') + 5;

    const result = formatInlineUnifiedDiff(text, budget);
    expect(result).toEqual({
      mode: 'inline',
      inlineText: `${line1}${line2}`,
      truncated: true,
      totalBytes: Buffer.byteLength(text, 'utf8'),
      displayedBytes: Buffer.byteLength(line1 + line2, 'utf8'),
    });
  });
});
