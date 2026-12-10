import { describe, expect, it } from 'vitest';
import { summarizePresentationPageChanges } from './summarizePresentationPageChanges';

describe('一版改了哪几页（页码按这一版）', () => {
  it('原位改写的页算“改了”，不算删一页加一页', () => {
    expect(summarizePresentationPageChanges(['A', 'B', 'C', 'D', 'E'], ['A', 'B2', 'C', 'D', 'E2'])).toEqual({
      kind: 'pages', changed: [2, 5], added: [], removedCount: 0,
    });
  });

  it('中间插页：后面的页只是挪了位置，不算改动', () => {
    expect(summarizePresentationPageChanges(['A', 'B', 'C'], ['A', 'X', 'B', 'C'])).toEqual({
      kind: 'pages', changed: [], added: [2], removedCount: 0,
    });
  });

  it('删页只给页数；同时改了别的页也一并说出', () => {
    expect(summarizePresentationPageChanges(['A', 'B', 'C', 'D'], ['A2', 'C', 'D'])).toEqual({
      kind: 'pages', changed: [1], added: [], removedCount: 1,
    });
  });

  it('末尾追加与整份重写', () => {
    expect(summarizePresentationPageChanges(['A', 'B'], ['A', 'B', 'C', 'D'])).toEqual({
      kind: 'pages', changed: [], added: [3, 4], removedCount: 0,
    });
    expect(summarizePresentationPageChanges(['A', 'B'], ['X', 'Y', 'Z'])).toEqual({
      kind: 'pages', changed: [1, 2], added: [3], removedCount: 0,
    });
  });

  it('页面都没变（只改了标题或主题）说成整体改动', () => {
    expect(summarizePresentationPageChanges(['A', 'B'], ['A', 'B'])).toEqual({ kind: 'document' });
  });
});
