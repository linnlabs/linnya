import { describe, expect, it } from 'vitest';
import { canUseMarkdownEmphasis, wrapMarkdownEmphasis } from '../src/index.js';

describe('Markdown 强调分隔符的可读性', () => {
  it.each([
    ['', '注意：', '后文'], ['前', '“可以”', '后'], ['a', '（全角）', 'b'], ['ᅡ', '`code`', '가'],
    ['𠀀', '[链接](url)', '𠀁'], ['葛\u{e0100}', '"字"', '后'], ['甲\ufe00', '“乙”', '丙'],
    ['', '“好”\ufe01', 'ok'], ['你', '🙂', '好'], ['foo', 'bar', 'baz'], [' ', 'A:', '！'],
  ])('允许 %s**%s**%s', (before, body, after) => {
    expect(wrapMarkdownEmphasis('bold', body, before, after)).toBe(`**${body}**`);
  });

  it('相邻分隔符要能同时关闭前段、打开后段，转义的字面星号不合并', () => {
    expect(wrapMarkdownEmphasis('italic', '乙', '**甲**', '后')).toBe('*乙*');
    expect(wrapMarkdownEmphasis('italic', '~~b~~', '**a**', '后')).toBe('<em>~~b~~</em>');
    expect(wrapMarkdownEmphasis('strike', '乙', '**x:**', '后')).toBe('<del>乙</del>');
    expect(wrapMarkdownEmphasis('bold', '\\*甲\\*', '前', '后')).toBe('**\\*甲\\***');
  });

  it.each([
    ['foo', 'bar:', 'baz'], ['foo', '“中文”', 'bar'], ['100', '%', '增长'], ['中文', '100%', 'off'],
    ['foo', '🙂', 'bar'], ['foo', '`code`', 'bar'], ['', '“好”\ufe0e', 'ok'], ['a', '*word:*', 'b'],
    ['', ' 说明', ''], ['', '说明 ', ''],
  ])('拒绝 %s**%s**%s', (before, body, after) => {
    expect(canUseMarkdownEmphasis('**', body, before, after)).toBe(false);
  });
});
