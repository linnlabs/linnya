import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, PositiveIntegerSchema } from './scalar-schemas';

/**
 * 评论的文字定位：评论说的是一段文字里的哪几个字。
 *
 * 不在正文里插标记，只记位置和原文，打开时再对回去。选区两头各记一小段，中间不记：
 * 选中整篇写一条评论也只多存几百字，要用完整原文时按两头从当前内容里取。
 *
 * 位置按 UTF-16 下标算。行内引用、公式等没有固定文字的节点各占一位（{@link DOCUMENT_COMMENT_INLINE_ATOM}），
 * 换行是 `\n`；一部分内容里有多个文字块（例如表格的单元格）时用 `\n` 连接。
 */

/** 选区开头、结尾各记这么多字；整个选区不超过它时，`text` 就是完整原文。 */
export const DOCUMENT_COMMENT_QUOTE_TEXT_LENGTH = 300;

/** 原文前后各带这么多字。同样的话在一段里出现多次时，靠它认出是哪一处。 */
export const DOCUMENT_COMMENT_QUOTE_CONTEXT_LENGTH = 16;

/** 行内引用、公式等节点在定位文字里的占位。它们的显示文字会随目标改名而变，不能参与比对。 */
export const DOCUMENT_COMMENT_INLINE_ATOM = '\uFFFC';

/** 短于这个长度的文字很容易在别处重复，不能只凭“出现过”就认定是原来那处。 */
const DISTINCTIVE_TEXT_LENGTH = 8;

/** 范围里增减过段落时，找结尾最多看到预期那一段后面这么多段。 */
const END_SEARCH_BLOCKS_AFTER = 8;

const QuoteTextSchema = NonEmptyStringSchema.max(DOCUMENT_COMMENT_QUOTE_TEXT_LENGTH);
const QuoteContextSchema = z.string().max(DOCUMENT_COMMENT_QUOTE_CONTEXT_LENGTH);

export const DocumentCommentQuoteSchema = z.object({
  /** 选区开头在评论所在那一段里的位置。 */
  start: NonNegativeIntegerSchema,
  /** 选区开头的原文。 */
  text: QuoteTextSchema,
  /** 紧挨在选区前面的文字；比上限短说明已经到段首。 */
  before: QuoteContextSchema,
  /** 紧挨在选区后面的文字；比上限短说明已经到段尾。有 `end` 时后面仍是选区，固定为空。 */
  after: QuoteContextSchema,
  /** 选区超过 `text` 的上限，或跨到后面几段时，另记结尾。 */
  end: z.object({
    /** 结尾在往后第几段，0 是同一段。 */
    block: NonNegativeIntegerSchema,
    /** 结尾在那一段里的位置（不含）。 */
    offset: PositiveIntegerSchema,
    /** 结尾之前的原文。 */
    text: QuoteTextSchema,
  }).strict().optional(),
}).strict();

export type DocumentCommentQuote = z.infer<typeof DocumentCommentQuoteSchema>;

/** 从评论所在那一段起数，读往后第几段的文字；没有这一段时返回 null。 */
export type DocumentCommentBlockTextReader = (block: number) => string | null;

/** 选中的范围。开头总在评论所在的那一段。 */
export interface DocumentCommentTextRange {
  readonly start: number;
  readonly end: { readonly block: number; readonly offset: number };
}

export interface DocumentCommentQuoteMatch extends DocumentCommentTextRange {
  /** 开头和结尾都对上。只剩开头时范围缩到开头那一截，界面仍指得到位置，但要写明原文已改动。 */
  readonly intact: boolean;
}

/** 截取时不切开表情等占两个下标的字。 */
function headOf(text: string, length: number): string {
  if (text.length <= length) return text;
  const code = text.charCodeAt(length - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? length - 1 : length);
}

function tailOf(text: string, length: number): string {
  if (text.length <= length) return text;
  const start = text.length - length;
  const code = text.charCodeAt(start);
  return text.slice(code >= 0xdc00 && code <= 0xdfff ? start + 1 : start);
}

/**
 * 把选中的范围记成定位。
 *
 * 两头都要落在有文字的地方：开头停在段尾、结尾停在段首时，调用方先收到有文字的那一段，
 * 否则评论会挂到用户没有选中的段落上。
 */
export function captureDocumentCommentQuote(
  readBlock: DocumentCommentBlockTextReader,
  range: DocumentCommentTextRange,
): DocumentCommentQuote {
  const first = readBlock(0);
  const last = readBlock(range.end.block);
  if (first === null || last === null) throw new Error('[DocumentCommentQuote] 选中的段落不存在');
  const spansBlocks = range.end.block > 0;
  const selected = spansBlocks ? first.slice(range.start) : first.slice(range.start, range.end.offset);
  const text = headOf(selected, DOCUMENT_COMMENT_QUOTE_TEXT_LENGTH);
  const continues = spansBlocks || text.length < selected.length;
  return DocumentCommentQuoteSchema.parse({
    start: range.start,
    text,
    before: tailOf(first.slice(0, range.start), DOCUMENT_COMMENT_QUOTE_CONTEXT_LENGTH),
    after: continues ? '' : headOf(first.slice(range.end.offset), DOCUMENT_COMMENT_QUOTE_CONTEXT_LENGTH),
    ...(continues ? {
      end: {
        block: range.end.block,
        offset: range.end.offset,
        text: tailOf(
          last.slice(spansBlocks ? 0 : range.start, range.end.offset),
          DOCUMENT_COMMENT_QUOTE_TEXT_LENGTH,
        ),
      },
    } : {}),
  });
}

/** 从选区往外数，前文连续对上几个字；原来就在段首时，现在仍在段首也算对上一个。 */
function matchBefore(text: string, index: number, before: string): number {
  let count = 0;
  while (count < before.length && index - count > 0
    && text[index - count - 1] === before[before.length - count - 1]) count += 1;
  const reachedStart = before.length < DOCUMENT_COMMENT_QUOTE_CONTEXT_LENGTH
    && count === before.length && index === count;
  return reachedStart ? count + 1 : count;
}

function matchAfter(text: string, index: number, after: string): number {
  let count = 0;
  while (count < after.length && index + count < text.length && text[index + count] === after[count]) count += 1;
  const reachedEnd = after.length < DOCUMENT_COMMENT_QUOTE_CONTEXT_LENGTH
    && count === after.length && index + count === text.length;
  return reachedEnd ? count + 1 : count;
}

/** 原文出现多次时取前后文对得最多的一处，一样多时取离原位置最近的。 */
function locateStart(text: string, quote: DocumentCommentQuote): number | null {
  let best: { index: number; context: number } | null = null;
  let occurrences = 0;
  for (let index = text.indexOf(quote.text); index !== -1; index = text.indexOf(quote.text, index + 1)) {
    occurrences += 1;
    // 同一段里还没选完时，`text` 后面是什么没有记。跨到后面几段时它一直到段尾，现在仍到段尾就算对上一个：
    // 从“背景”这样的短标题选起，前后都没有别的字可以作证。
    const context = matchBefore(text, index, quote.before)
      + (quote.end?.block === 0 ? 0 : matchAfter(text, index + quote.text.length, quote.after));
    if (!best || context > best.context
      || (context === best.context && Math.abs(index - quote.start) < Math.abs(best.index - quote.start))) {
      best = { index, context };
    }
  }
  if (!best) return null;
  // 指错比找不到更糟：短词要有至少两个字的前后文作证（只对上一个字常常是碰巧），重复出现的长句至少一个字。
  const required = quote.text.length < DISTINCTIVE_TEXT_LENGTH ? 2 : occurrences > 1 ? 1 : 0;
  return best.context < required ? null : best.index;
}

function locateEnd(
  readBlock: DocumentCommentBlockTextReader,
  quote: DocumentCommentQuote,
  end: NonNullable<DocumentCommentQuote['end']>,
  start: number,
): DocumentCommentTextRange['end'] | null {
  const candidates = Array.from({ length: end.block + END_SEARCH_BLOCKS_AFTER + 1 }, (_, block) => block)
    .sort((left, right) => Math.abs(left - end.block) - Math.abs(right - end.block));
  for (const block of candidates) {
    // 换了段落还只认得一两个字时不算找到，理由同开头。
    if (block !== end.block && end.text.length < DISTINCTIVE_TEXT_LENGTH) continue;
    const text = readBlock(block);
    if (text === null) continue;
    const shift = block === 0 && end.block === 0 ? start - quote.start : 0;
    const expected = end.offset - end.text.length + shift;
    let nearest: number | null = null;
    for (let index = text.indexOf(end.text); index !== -1; index = text.indexOf(end.text, index + 1)) {
      // 同一段里结尾不能落在开头那一截之前。
      if (block === 0 && index + end.text.length < start + quote.text.length) continue;
      if (nearest === null || Math.abs(index - expected) < Math.abs(nearest - expected)) nearest = index;
    }
    if (nearest !== null) return { block, offset: nearest + end.text.length };
  }
  return null;
}

/** 在当前内容里找回评论说的那几个字；开头已经找不到时返回 null，评论退回到所在的那一段。 */
export function locateDocumentCommentQuote(
  readBlock: DocumentCommentBlockTextReader,
  quote: DocumentCommentQuote,
): DocumentCommentQuoteMatch | null {
  const first = readBlock(0);
  const start = first === null ? null : locateStart(first, quote);
  if (start === null) return null;
  const headEnd = { block: 0, offset: start + quote.text.length };
  if (!quote.end) return { start, end: headEnd, intact: true };
  const end = locateEnd(readBlock, quote, quote.end, start);
  return end ? { start, end, intact: true } : { start, end: headEnd, intact: false };
}

/** 写评论时留下的内容摘录长度，只用于显示和比对“原文有没有改动”。 */
export const DOCUMENT_COMMENT_EXCERPT_LENGTH = 200;

/**
 * 一段内容开头的摘录。写评论时和现在比对时都用它，两边截取方式一样才比得出“有没有改动”。
 * 行内引用、公式的占位没有可读的样子，不放进摘录；没有文字的返回 null。
 */
export function excerptDocumentCommentText(text: string | null): string | null {
  const readable = text?.split(DOCUMENT_COMMENT_INLINE_ATOM).join('') ?? '';
  return readable.trim() ? headOf(readable, DOCUMENT_COMMENT_EXCERPT_LENGTH) : null;
}
