import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_COMMENT_INLINE_ATOM,
  DOCUMENT_COMMENT_QUOTE_TEXT_LENGTH,
  captureDocumentCommentQuote,
  locateDocumentCommentQuote,
  type DocumentCommentQuoteMatch,
} from './document-comment-quote';

const reader = (...blocks: readonly string[]) => (block: number): string | null => blocks[block] ?? null;

/** 在一段里选中某处文字（第几次出现）写评论。 */
function commentOn(text: string, selected: string, occurrence = 0) {
  let start = -1;
  for (let count = 0; count <= occurrence; count += 1) start = text.indexOf(selected, start + 1);
  return captureDocumentCommentQuote(reader(text), { start, end: { block: 0, offset: start + selected.length } });
}

/** 找回来的完整文字；段落之间用竖线隔开，便于断言。 */
function matchedText(match: DocumentCommentQuoteMatch | null, ...blocks: readonly string[]): string | null {
  if (!match) return null;
  if (match.end.block === 0) return blocks[0].slice(match.start, match.end.offset);
  return [
    blocks[0].slice(match.start),
    ...blocks.slice(1, match.end.block),
    blocks[match.end.block].slice(0, match.end.offset),
  ].join('|');
}

describe('评论的文字定位', () => {
  it('内容没变时指回原来那几个字', () => {
    const text = '第一季度成本上升，主要来自原料。';
    expect(matchedText(locateDocumentCommentQuote(reader(text), commentOn(text, '成本上升')), text)).toBe('成本上升');
  });

  it('前面加了一句，仍指同样的文字', () => {
    const quote = commentOn('第一季度成本上升，主要来自原料。', '成本上升');
    const next = '先说结论：需要控制预算。第一季度成本上升，主要来自原料。';
    const match = locateDocumentCommentQuote(reader(next), quote);
    expect(match?.start).toBe(next.indexOf('成本上升'));
    expect(match?.intact).toBe(true);
  });

  it('同一个词出现多次，前面又插进同样的词，仍指原来那一处', () => {
    const quote = commentOn('人力成本不变，原料成本上升，物流成本下降。', '成本', 1);
    const next = '成本是重点。人力成本不变，成本结构也不变，原料成本上升，物流成本下降。';
    expect(locateDocumentCommentQuote(reader(next), quote)?.start).toBe(next.indexOf('原料成本') + 2);
  });

  it('原来那处改掉了，不会指到别处的同一个词', () => {
    const quote = commentOn('原料成本上升，建议换供应商。', '成本');
    expect(locateDocumentCommentQuote(reader('我们重新谈了价格。另外，运输环节的成本由对方承担。'), quote)).toBeNull();
    // 碰巧有一个字相同也不算。
    expect(locateDocumentCommentQuote(reader('另外，涂料成本由对方承担。'), quote)).toBeNull();
  });

  it('同样的话重复出现又都对不上前后文时，不猜', () => {
    const quote = commentOn('甲方应在十日内完成付款，逾期计息。', '应在十日内完成付款');
    const next = '一、乙应在十日内完成付款；二、丙应在十日内完成付款；';
    expect(locateDocumentCommentQuote(reader(next), quote)).toBeNull();
  });

  it('原文改写后找不到', () => {
    const quote = commentOn('这段写得有些啰嗦，需要再改短一些。', '写得有些啰嗦');
    expect(locateDocumentCommentQuote(reader('这段已经改短。'), quote)).toBeNull();
  });

  it('很长的选区只记两头，中间改动后范围仍然完整', () => {
    const paragraph = `开头这一句。${'中间的说明文字。'.repeat(120)}最后这一句。`;
    const quote = captureDocumentCommentQuote(reader(paragraph), {
      start: 0, end: { block: 0, offset: paragraph.length },
    });
    expect(quote.text.length + (quote.end?.text.length ?? 0)).toBeLessThanOrEqual(2 * DOCUMENT_COMMENT_QUOTE_TEXT_LENGTH);
    const middle = Math.floor(paragraph.length / 2);
    const next = `${paragraph.slice(0, middle)}（新增一句补充）${paragraph.slice(middle)}`;
    expect(matchedText(locateDocumentCommentQuote(reader(next), quote), next)).toBe(next);
  });

  describe('跨三段的选区', () => {
    const blocks = ['第一段的前半句，从这里开始选。', '第二段整段都在范围里。', '第三段选到这里为止，后面不算。'];
    const quote = captureDocumentCommentQuote(reader(...blocks), {
      start: blocks[0].indexOf('从这里'), end: { block: 2, offset: '第三段选到这里为止'.length },
    });

    it('内容没变时范围不变', () => {
      expect(matchedText(locateDocumentCommentQuote(reader(...blocks), quote), ...blocks))
        .toBe('从这里开始选。|第二段整段都在范围里。|第三段选到这里为止');
    });

    it('从很短的标题选起也认得出来；标题改了就算原文已改动', () => {
      const read = reader('背景', '去年的方案没有写清付款条件。');
      const quote = captureDocumentCommentQuote(read, { start: 0, end: { block: 1, offset: 5 } });
      expect(locateDocumentCommentQuote(read, quote)).toEqual({ start: 0, end: { block: 1, offset: 5 }, intact: true });
      expect(locateDocumentCommentQuote(reader('背景与现状', '去年的方案没有写清付款条件。'), quote)).toBeNull();
    });

    it('中间增加或删掉一段后，结尾仍在原来那句话', () => {
      const added = [blocks[0], blocks[1], '新加的一段。', blocks[2]];
      expect(locateDocumentCommentQuote(reader(...added), quote)?.end).toEqual({ block: 3, offset: '第三段选到这里为止'.length });
      const removed = [blocks[0], blocks[2]];
      expect(locateDocumentCommentQuote(reader(...removed), quote)?.end).toEqual({ block: 1, offset: '第三段选到这里为止'.length });
    });

    it('结尾改掉后只剩开头那一截，并说明不完整', () => {
      const next = [blocks[0], blocks[1], '这一段全部重写了。'];
      const match = locateDocumentCommentQuote(reader(...next), quote);
      expect(match?.intact).toBe(false);
      expect(matchedText(match, ...next)).toBe('从这里开始选。');
    });
  });

  it('行内引用占一位，引用的文档改名不影响定位', () => {
    const text = `见${DOCUMENT_COMMENT_INLINE_ATOM}第三节的结论，需要复核。`;
    const quote = commentOn(text, `${DOCUMENT_COMMENT_INLINE_ATOM}第三节的结论`);
    const next = `补一句。${text}`;
    expect(locateDocumentCommentQuote(reader(next), quote)?.start).toBe(next.indexOf(DOCUMENT_COMMENT_INLINE_ATOM));
  });

  it('截取前后文和长选区时不切开表情', () => {
    const text = `${'🙂'.repeat(200)}目标${'🙂'.repeat(200)}`;
    const quote = commentOn(text, '目标');
    expect(quote.before).toBe('🙂'.repeat(8));
    expect(quote.after).toBe('🙂'.repeat(8));
    const long = captureDocumentCommentQuote(reader(`x${text}`), { start: 0, end: { block: 0, offset: text.length + 1 } });
    // 切开的半个表情经过编码会变成替换字符，往返后就不相等。
    const roundTrip = (value: string) => new TextDecoder().decode(new TextEncoder().encode(value));
    expect(roundTrip(long.text)).toBe(long.text);
    expect(roundTrip(long.end?.text ?? '')).toBe(long.end?.text);
  });
});
