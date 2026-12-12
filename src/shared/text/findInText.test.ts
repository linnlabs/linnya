import { describe, expect, it } from 'vitest';

import { findInText } from './findInText';

describe('findInText', () => {
  it('忽略全半角、大小写和断行，上下文截自原文', () => {
    const text = '「２０４０年度エネルギー需給見\n通し」が実現した場合、２０４０年度エネルギー自給率は３～４割程度が見込まれる。';
    const found = findInText(text, '2040年度エネルギー自給率は3~4割程度', 5);
    expect(found.count).toBe(1);
    expect(found.matches[0]!.context).toContain('２０４０年度エネルギー自給率は３～４割程度');
    expect(findInText(text, '需給見通し', 5).count).toBe(1);
    expect(findInText('Revenue GREW in Asia', 'revenue grew', 5).count).toBe(1);
  });

  it('只保留前若干处上下文，但计数完整', () => {
    const found = findInText('tax tax tax tax', 'tax', 2);
    expect(found.count).toBe(4);
    expect(found.matches).toHaveLength(2);
  });

  it('空页或只有空白的查询不命中', () => {
    expect(findInText('', 'x', 5)).toEqual({ count: 0, matches: [] });
    expect(findInText('abc', ' \n', 5)).toEqual({ count: 0, matches: [] });
  });

  it('表情和扩展区汉字之后仍给出原文 UTF-16 区间', () => {
    expect(findInText('😀甲乙目标尾', '目标', 20, 0).matches[0]).toMatchObject({ start: 4, end: 6 });
    expect(findInText('𠀀目标', '目标', 1, 0).matches[0]).toMatchObject({ start: 2, end: 4 });
    expect(findInText('a😀b', '😀B', 1, 0).matches[0]).toMatchObject({ start: 1, end: 4 });
  });

  it('PDF 文字层前面一长串表情时，摘录仍包含命中词', () => {
    const text = `${'😀'.repeat(180)}LEAD TRUTHNEEDLE TAIL${'z'.repeat(300)}`;
    const found = findInText(text, 'truthneedle', 1);
    const match = found.matches[0]!;
    expect(text.slice(match.start, match.end)).toBe('TRUTHNEEDLE');
    expect(match.context).toContain('TRUTHNEEDLE');
  });

  it('一个字符经 NFKC 展开成几个字时，命中落回原来那一个字符', () => {
    // ㍿ 归一化为“株式会社”。
    expect(findInText('甲㍿乙', '株式会社', 1, 0).matches[0]).toMatchObject({ start: 1, end: 2 });
    expect(findInText('甲㍿乙', '式会', 1, 0).matches[0]).toMatchObject({ start: 1, end: 2 });
    expect(findInText('😀㍿目标', '社目标', 1, 0).matches[0]).toMatchObject({ start: 2, end: 5 });
  });

  it('上下文宽度可调，给出原文偏移', () => {
    const found = findInText('0123456789 target 0123456789', 'target', 1, 3);
    expect(found.matches[0]).toEqual({ start: 11, end: 17, context: '…89 target 01…' });
  });
});
