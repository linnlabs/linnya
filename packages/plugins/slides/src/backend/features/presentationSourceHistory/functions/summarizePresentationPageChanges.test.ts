import { describe, expect, it } from 'vitest';
import type { PresentationPageFingerprint } from './presentationPageContent';
import { summarizePresentationPageChanges } from './summarizePresentationPageChanges';

/** 'B2' 是一页的内容；写成 'b:B2' 时 b 是源码里的 slideKey。 */
function pages(...items: readonly string[]): readonly PresentationPageFingerprint[] {
  return items.map(item => {
    const [first, second] = item.split(':');
    return second === undefined ? { content: first, slideKey: undefined } : { content: second, slideKey: first };
  });
}
const summarize = (before: readonly string[], after: readonly string[]) =>
  summarizePresentationPageChanges(pages(...before), pages(...after));

describe('一版改了哪几页（页码按这一版）', () => {
  it('原位改写的页算“改了”，不算删一页加一页', () => {
    expect(summarize(['A', 'B', 'C', 'D', 'E'], ['A', 'B2', 'C', 'D', 'E2'])).toEqual({
      kind: 'pages', changed: [2, 5], added: [], removedCount: 0,
    });
  });

  it('中间插页：后面的页只是挪了位置，不算改动', () => {
    expect(summarize(['A', 'B', 'C'], ['A', 'X', 'B', 'C'])).toEqual({
      kind: 'pages', changed: [], added: [2], removedCount: 0,
    });
  });

  it('在改过的页前面插页：有 slideKey 时认得出哪页是新增、哪页是改动', () => {
    expect(summarize(['a:A', 'b:B', 'c:C'], ['a:A', 'x:X', 'b:B2', 'c:C'])).toEqual({
      kind: 'pages', changed: [3], added: [2], removedCount: 0,
    });
  });

  it('换了位置的页说成移动，不说成新增一页又删除一页；换位置同时改了内容算改动', () => {
    expect(summarize(['A', 'B', 'C', 'D'], ['A', 'C', 'D', 'B'])).toEqual({
      kind: 'pages', changed: [], added: [], moved: [4], removedCount: 0,
    });
    expect(summarize(['a:A', 'b:B', 'c:C', 'd:D'], ['a:A', 'c:C', 'd:D', 'b:B2'])).toEqual({
      kind: 'pages', changed: [4], added: [], removedCount: 0,
    });
  });

  it('删页只给页数；同时改了别的页也一并说出', () => {
    expect(summarize(['A', 'B', 'C', 'D'], ['A2', 'C', 'D'])).toEqual({
      kind: 'pages', changed: [1], added: [], removedCount: 1,
    });
  });

  it('末尾追加与整份重写', () => {
    expect(summarize(['A', 'B'], ['A', 'B', 'C', 'D'])).toEqual({
      kind: 'pages', changed: [], added: [3, 4], removedCount: 0,
    });
    expect(summarize(['A', 'B'], ['X', 'Y', 'Z'])).toEqual({
      kind: 'pages', changed: [1, 2], added: [3], removedCount: 0,
    });
  });

  it('页面都没变（只改了标题或主题）说成整体改动', () => {
    expect(summarize(['A', 'B'], ['A', 'B'])).toEqual({ kind: 'document' });
  });
});
