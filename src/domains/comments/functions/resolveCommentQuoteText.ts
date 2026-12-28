import {
  captureDocumentCommentQuote,
  type DocumentCommentQuote,
} from '@app/schemas';

/** 在评论所在部分的文字里找调用方给的原文。找不到、出现多次和唯一命中分开交给调用方说明。 */
export type DocumentCommentQuoteTextResolution =
  | { readonly status: 'ok'; readonly quote: DocumentCommentQuote }
  | { readonly status: 'not_found' }
  | { readonly status: 'ambiguous'; readonly occurrences: number };

/**
 * 按评论定位的同一份文字口径查找原文：同一段里出现多次就不猜，提示调用方把原文写长一点。
 * 这里只做文字查找与记录，不认识文档类型，也不另取正文。
 */
export function resolveCommentQuoteText(
  text: string | null,
  words: string,
): DocumentCommentQuoteTextResolution {
  if (text === null || words.length === 0) return { status: 'not_found' };
  let first = -1;
  let occurrences = 0;
  for (let index = text.indexOf(words); index !== -1; index = text.indexOf(words, index + 1)) {
    if (first === -1) first = index;
    occurrences += 1;
  }
  if (occurrences === 0) return { status: 'not_found' };
  if (occurrences > 1) return { status: 'ambiguous', occurrences };
  return {
    status: 'ok',
    quote: captureDocumentCommentQuote(block => (block === 0 ? text : null), {
      start: first,
      end: { block: 0, offset: first + words.length },
    }),
  };
}
