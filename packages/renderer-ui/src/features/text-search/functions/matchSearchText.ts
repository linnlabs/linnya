import PinyinMatch from 'pinyin-match';
import {
  SEARCH_MATCH_SCORE,
  type SearchFilterOptions,
  type SearchMatchOptions,
  type SearchMatchRange,
  type SearchTextMatch,
} from '../definitions/textSearch';

function foldText(text: string): string {
  // 只折叠全角 ASCII 和空格。NFKC 还会展开连字、带圈数字等，改变原文及其下标。
  return text.replace(/[\uFF01-\uFF5E\u3000]/g, char =>
    char === '\u3000' ? ' ' : String.fromCharCode(char.charCodeAt(0) - 0xFEE0)
  ).toLowerCase();
}

function queryWords(query: string): string[] {
  // 拼音库会去掉词间空格，必须先拆词才能支持乱序和跨字段搜索。
  return foldText(query).match(/\S+/g) ?? [];
}

/** 只筛选时不收集区间。未命中返回 0，调用方会丢弃未完成的子序列。 */
function scoreWord(
  text: string,
  word: string,
  options: SearchMatchOptions,
  ranges?: SearchMatchRange[],
): number {
  const start = text.indexOf(word);
  if (start >= 0) {
    ranges?.push({ start, end: start + word.length });
    if (text === word) return SEARCH_MATCH_SCORE.exact;
    return start === 0 ? SEARCH_MATCH_SCORE.prefix : SEARCH_MATCH_SCORE.substring;
  }

  if (/\p{Script=Latin}/u.test(word) && /\p{Script=Han}/u.test(text)) {
    const match = PinyinMatch.match(text, word);
    if (match) {
      ranges?.push({ start: match[0], end: match[1] + 1 });
      return SEARCH_MATCH_SCORE.pinyin;
    }
  }

  if (!options.subsequence || word.length < 2) return 0;
  let offset = 0;
  for (const char of word) {
    const index = text.indexOf(char, offset);
    if (index < 0) return 0;
    offset = index + char.length;
    ranges?.push({ start: index, end: offset });
  }
  return SEARCH_MATCH_SCORE.subsequence;
}

/** 拼音库按 NFD 去声调后的文本给位置，韩文会展开、组合重音会消失。转小写也可能展开字符（İ）。 */
function originalRange(text: string, range: SearchMatchRange, pinyin: boolean): SearchMatchRange {
  let start = 0;
  let end = 0;
  let offset = 0;
  for (const char of text) {
    const lower = char.toLowerCase();
    offset += pinyin ? lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '').length : lower.length;
    end += char.length;
    if (offset <= range.start) start = end;
    if (offset >= range.end) break;
  }
  return { start, end };
}

function mergeRanges(ranges: SearchMatchRange[]): SearchMatchRange[] {
  const merged: SearchMatchRange[] = [];
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const previous = merged[merged.length - 1];
    // 相邻命中也连成一个高亮片段，避免把同一段连续文字逐字拆开。
    if (previous && previous.end >= range.start) {
      merged[merged.length - 1] = { start: previous.start, end: Math.max(previous.end, range.end) };
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/** 单段文字的相关度与原文高亮。空查询没有可高亮的内容。 */
export function matchSearchText(text: string, query: string, options: SearchMatchOptions = {}): SearchTextMatch | null {
  const words = queryWords(query);
  if (words.length === 0) return null;

  const folded = foldText(text);
  const ranges: SearchMatchRange[] = [];
  let score: number = SEARCH_MATCH_SCORE.exact;
  for (const word of words) {
    const hits: SearchMatchRange[] = [];
    const wordScore = scoreWord(folded, word, options, hits);
    if (!wordScore) return null;
    score = Math.min(score, wordScore);
    const pinyin = wordScore === SEARCH_MATCH_SCORE.pinyin;
    for (const hit of hits) {
      ranges.push(pinyin || folded.length !== text.length ? originalRange(text, hit, pinyin) : hit);
    }
  }
  return { score, ranges: mergeRanges(ranges) };
}

interface FoldedAlias {
  readonly text: string;
  /** 折叠后文本里每个词的起点：开头、分隔符之后、小写转大写处，以及一段连续汉字的第一个字。 */
  readonly wordStarts: ReadonlySet<number>;
}

function foldAlias(alias: string): FoldedAlias {
  let text = '';
  const wordStarts = new Set<number>();
  let previous: string | undefined;
  for (const char of alias) {
    const isWordChar = /[\p{L}\p{N}]/u.test(char);
    const startsWord = isWordChar && (
      previous === undefined
      || !/[\p{L}\p{N}]/u.test(previous)
      || (/\p{Ll}/u.test(previous) && /\p{Lu}/u.test(char))
      || (/\p{Script=Han}/u.test(char) && !/\p{Script=Han}/u.test(previous))
    );
    if (startsWord) wordStarts.add(text.length);
    text += foldText(char);
    previous = char;
  }
  return { text, wordStarts };
}

/** 别名用户看不见，只认从词首开始、至少两个字符的命中；汉字查询词照常按子串命中。 */
function scoreAlias(alias: FoldedAlias, word: string, options: SearchMatchOptions): number {
  if (/\p{Script=Han}/u.test(word)) {
    return alias.text.includes(word) ? SEARCH_MATCH_SCORE.substring : 0;
  }
  if ([...word].length < 2) return 0;

  for (const start of alias.wordStarts) {
    if (alias.text.startsWith(word, start)) return SEARCH_MATCH_SCORE.prefix;
  }

  if (/\p{Script=Latin}/u.test(word) && /\p{Script=Han}/u.test(alias.text)) {
    const match = PinyinMatch.match(alias.text, word);
    if (match && alias.wordStarts.has(match[0])) return SEARCH_MATCH_SCORE.pinyin;
  }

  if (!options.subsequence) return 0;
  // 跳字也必须从某个词的开头起步：cblk 能找到 codeBlock，单靠词中间的字母凑不出命中。
  const [first, ...rest] = [...word];
  for (const start of alias.wordStarts) {
    if (!alias.text.startsWith(first, start)) continue;
    let offset = start + first.length;
    const matched = rest.every(char => {
      const index = alias.text.indexOf(char, offset);
      if (index < 0) return false;
      offset = index + char.length;
      return true;
    });
    if (matched) return SEARCH_MATCH_SCORE.subsequence;
  }
  return 0;
}

/**
 * `fields` 是界面上看得到的文字，按完整规则命中；`options.aliases` 是看不到的别名，只按词首命中。
 * 每个词可以命中不同字段，空查询保留全部候选。
 */
export function matchesSearchQuery(fields: readonly string[], query: string, options: SearchFilterOptions = {}): boolean {
  const words = queryWords(query);
  if (words.length === 0) return true;
  const texts = fields.map(foldText);
  const aliases = (options.aliases ?? []).map(foldAlias);
  return words.every(word =>
    texts.some(text => scoreWord(text, word, options) > 0)
    || aliases.some(alias => scoreAlias(alias, word, options) > 0)
  );
}
