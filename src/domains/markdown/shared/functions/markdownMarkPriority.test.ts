import { describe, expect, it } from 'vitest';

import {
  MARKDOWN_INLINE_MARK_PRIORITY,
  compareMarkdownInlineMarkPriority,
  getMarkdownInlineMarkPriority,
} from './markdownMarkPriority';

describe('markdownMarkPriority', () => {
  it('orders links outermost, emphasis marks in the middle, and inline code innermost', () => {
    const marks = ['code', 'strike', 'link', 'italic', 'bold'];
    expect([...marks].sort(compareMarkdownInlineMarkPriority)).toEqual([
      'link',
      'bold',
      'italic',
      'strike',
      'code',
    ]);
    expect(MARKDOWN_INLINE_MARK_PRIORITY.link).toBeLessThan(MARKDOWN_INLINE_MARK_PRIORITY.bold);
    expect(MARKDOWN_INLINE_MARK_PRIORITY.strike).toBeLessThan(MARKDOWN_INLINE_MARK_PRIORITY.code);
  });

  it('returns null priority for non-syntax pass-through marks and unknown keys', () => {
    expect(getMarkdownInlineMarkPriority('revisionMark')).toBeNull();
    expect(getMarkdownInlineMarkPriority('textColor')).toBeNull();
    expect(getMarkdownInlineMarkPriority('textHighlight')).toBeNull();
    expect(getMarkdownInlineMarkPriority('toString')).toBeNull();
  });
});
