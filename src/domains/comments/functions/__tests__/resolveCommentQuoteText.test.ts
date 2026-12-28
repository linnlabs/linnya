import { describe, expect, it } from 'vitest';
import { DOCUMENT_COMMENT_INLINE_ATOM, locateDocumentCommentQuote } from '@app/schemas';
import { resolveCommentQuoteText } from '../resolveCommentQuoteText';

describe('评论原文定位', () => {
  it('唯一命中时记下定位，并能找回同样的文字', () => {
    const text = '先做访谈，再写方案。';
    const result = resolveCommentQuoteText(text, '再写方案');
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    const match = locateDocumentCommentQuote(block => (block === 0 ? text : null), result.quote);
    expect(match).toMatchObject({ start: text.indexOf('再写方案'), intact: true });
  });

  it('找不到和出现多次分开返回，多次时给出次数', () => {
    expect(resolveCommentQuoteText('预算待定', '不存在')).toEqual({ status: 'not_found' });
    expect(resolveCommentQuoteText('先做访谈，先做访谈。', '先做访谈'))
      .toEqual({ status: 'ambiguous', occurrences: 2 });
    expect(resolveCommentQuoteText(null, '任意')).toEqual({ status: 'not_found' });
  });

  it('跨行、引用或公式占位都按同一份块文字定位', () => {
    const text = `第一行\n第二行，见${DOCUMENT_COMMENT_INLINE_ATOM}第三节`;
    const crossLine = resolveCommentQuoteText(text, '第一行\n第二行');
    expect(crossLine.status).toBe('ok');
    if (crossLine.status === 'ok') expect(crossLine.quote.text).toBe('第一行\n第二行');
    const withAtom = resolveCommentQuoteText(text, `见${DOCUMENT_COMMENT_INLINE_ATOM}第三节`);
    expect(withAtom.status).toBe('ok');
    if (withAtom.status === 'ok') {
      const match = locateDocumentCommentQuote(block => (block === 0 ? text : null), withAtom.quote);
      expect(match).toMatchObject({ start: text.indexOf('见'), intact: true });
    }
  });
});
