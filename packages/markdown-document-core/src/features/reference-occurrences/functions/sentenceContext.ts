import type { OccurrenceContext } from '../definitions/referenceOccurrence';

/** 前文、后文各自最多保留的字数；再长就截断并加“…”，列表里一处占两三行以内。 */
const CONTEXT_MAX_CHARACTERS = 60;
/** 这一处前面同一句里不到这么多字（例如“原话出处 [引用]”）时，带上前一句，否则看不出在说什么。 */
const SHORT_LEAD_CHARACTERS = 8;

/** 句末：中文句号、问号、叹号、分号，英文的同类标点，换行；英文句点要后面跟空白或到行尾才算。 */
function isSentenceEnd(text: string, index: number): boolean {
  const character = text[index];
  if ('。！？；!?;\n'.includes(character)) return true;
  return character === '.' && (index + 1 >= text.length || /\s/u.test(text[index + 1]));
}

function sentenceStart(text: string, from: number): number {
  for (let index = from - 1; index >= 0; index -= 1) if (isSentenceEnd(text, index)) return index + 1;
  return 0;
}

function compact(text: string): string {
  return text.replace(/\s+/gu, ' ');
}

/**
 * 一行文字里 [start, end) 这一处的前后文：所在的这一句，前面太短时多带一句。
 * 按字（码点）截断，不切开表情等两个 UTF-16 单元的字。
 */
export function readSentenceContext(text: string, start: number, end: number): OccurrenceContext {
  let leadStart = sentenceStart(text, start);
  if (leadStart > 0 && text.slice(leadStart, start).trim().length < SHORT_LEAD_CHARACTERS)
    leadStart = sentenceStart(text, leadStart - 1);
  let lead = Array.from(compact(text.slice(leadStart, start)).trimStart());
  let leadClipped = leadStart > 0;
  if (lead.length > CONTEXT_MAX_CHARACTERS) {
    lead = lead.slice(-CONTEXT_MAX_CHARACTERS);
    leadClipped = true;
  }

  let tailEnd = end;
  while (tailEnd < text.length && !isSentenceEnd(text, tailEnd)) tailEnd += 1;
  // 句末标点留在后文里，换行不留。
  if (tailEnd < text.length && text[tailEnd] !== '\n') tailEnd += 1;
  let tail = Array.from(compact(text.slice(end, tailEnd)).trimEnd());
  let tailClipped = false;
  if (tail.length > CONTEXT_MAX_CHARACTERS) {
    tail = tail.slice(0, CONTEXT_MAX_CHARACTERS);
    tailClipped = true;
  }

  return {
    before: (leadClipped ? '…' : '') + lead.join(''),
    hit: compact(text.slice(start, end)),
    after: tail.join('') + (tailClipped ? '…' : ''),
  };
}
