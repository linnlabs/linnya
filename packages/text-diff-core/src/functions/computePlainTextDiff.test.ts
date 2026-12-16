import { describe, expect, it } from 'vitest';

import {
  computeDiffStats,
  computePlainTextDiff,
  type PlainTextDiffSegment,
} from '../index.js';

function getTypes(segments: readonly PlainTextDiffSegment[]): PlainTextDiffSegment['type'][] {
  return segments.map(segment => segment.type);
}

describe('computePlainTextDiff', () => {
  it('handles pure tail append and middle insertion via fast path', () => {
    expect(computePlainTextDiff('原始内容', '原始内容，新增说明')).toEqual([
      { type: 'equal', text: '原始内容' },
      { type: 'insert', text: '，新增说明' },
    ]);

    expect(computePlainTextDiff('今天很好', '今天真的很好')).toEqual([
      { type: 'equal', text: '今天' },
      { type: 'insert', text: '真的' },
      { type: 'equal', text: '很好' },
    ]);

    expect(computePlainTextDiff('identical', 'identical')).toEqual([
      { type: 'equal', text: 'identical' },
    ]);
    expect(computePlainTextDiff('', '')).toEqual([]);
    expect(computePlainTextDiff('', 'added')).toEqual([{ type: 'insert', text: 'added' }]);
    expect(computePlainTextDiff('removed', '')).toEqual([{ type: 'delete', text: 'removed' }]);
  });

  it('produces readable insert/delete segments and accurate stats for partial & full rewrites', () => {
    const original = '今天开发了edit功能，很好。这个功能非常好。';
    const rewritten = '今天开发了edit功能，很优秀。这个功能特别优秀。\n\n（AI 模拟提示）';
    const segments = computePlainTextDiff(original, rewritten);
    const stats = computeDiffStats(segments);

    expect(stats.insertCount).toBeGreaterThanOrEqual(1);
    expect(stats.deleteCount).toBeGreaterThanOrEqual(1);
    expect(stats.insertChars).toBeGreaterThan(0);
    expect(stats.deleteChars).toBeGreaterThan(0);
    expect(getTypes(segments)).toContain('insert');
    expect(getTypes(segments)).toContain('delete');

    const merged = segments.filter(s => s.type !== 'delete').map(s => s.text).join('');
    expect(merged).toBe(rewritten);
  });

  it('handles Chinese paragraph partial rewrite and mixed CJK/English text', () => {
    const original =
      '在软件工程的浩瀚星海中，代码质量是衡量一个项目能否长久生存的关键指标。许多开发者往往只关注功能的实现，而忽视了代码的可读性与可维护性。这就好比盖房子，只在乎外观是否华丽，却不管地基是否牢固。随着时间的推移，技术债务会像滚雪球一样越积越多，最终导致项目崩溃。';
    const rewritten =
      '在软件工程的广袤宇宙中，代码质量是衡量一个项目能否长久生存的关键指标。优秀的工程师深知，代码不仅是写给机器执行的，更是写给人类阅读的。譬如盖房子，只在乎外观是否华丽，却不管结构是否稳健且安全。随着时间的推移，技术债务会像滚雪球一样越积越多，最终导致项目坍塌。';

    const segments = computePlainTextDiff(original, rewritten);
    const stats = computeDiffStats(segments);
    expect(stats.insertCount).toBeGreaterThan(1);
    expect(stats.deleteCount).toBeGreaterThan(1);
    expect(segments.some(s => s.type === 'insert' && s.text.includes('坍塌'))).toBe(true);
    expect(segments.some(s => s.type === 'delete' && s.text.includes('崩溃'))).toBe(true);
  });

  it('treats case differences as modifications', () => {
    const segments = computePlainTextDiff(
      'ApiResponse is returned by this API.',
      'APIResponse is returned by this api.',
    );
    const stats = computeDiffStats(segments);
    expect(stats.insertCount + stats.deleteCount).toBeGreaterThanOrEqual(1);
  });
});
