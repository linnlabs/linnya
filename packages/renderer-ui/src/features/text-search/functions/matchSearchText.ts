import {
  SEARCH_MATCH_SCORE,
  type SearchFilterOptions,
  type SearchMatchOptions,
  type SearchMatchRange,
  type SearchTextMatch,
} from '../definitions/textSearch';
import { readPinyinRuns, type PinyinRun } from './searchPinyin';

function foldText(text: string): string {
  // 只折叠全角 ASCII 和空格。NFKC 还会展开连字、带圈数字等，改变原文及其下标。
  return text.replace(/[！-～　]/g, char =>
    char === '　' ? ' ' : String.fromCharCode(char.charCodeAt(0) - 0xFEE0)
  ).toLowerCase();
}

function queryWords(query: string): string[] {
  // 先按空格拆词：每个词各自命中，支持乱序和跨字段搜索。
  return foldText(query).match(/\S+/g) ?? [];
}

/** 只由拉丁字母组成的词才按拼音读（ü 按 v）。带数字、符号或汉字的词只按原文匹配。 */
function pinyinQuery(word: string): string | null {
  const normalized = word.replace(/ü/g, 'v');
  return /^[a-z]+$/.test(normalized) ? normalized : null;
}

/**
 * 从一段汉字的第 `from` 个字起，看查询能不能连着对上：每个字打全拼或首字母都行，可以混着打（rqi、zdbianhao），
 * 最后一个字只打开头几个字母也算（riq）。返回对上的最后一个字之后的下标，对不上返回 -1。
 * 同一个字可能既能当全拼又能当首字母（xian 与 x），两条路都要试；记下失败的状态，长查询也不会重复回溯。
 */
function matchRunFrom(run: PinyinRun, from: number, query: string): number {
  const failed = new Set<number>();
  const step = (index: number, position: number): number => {
    if (position === query.length) return index;
    if (index >= run.length) return -1;
    const state = index * (query.length + 1) + position;
    if (failed.has(state)) return -1;
    const syllable = run[index].syllable;
    if (syllable.startsWith(query.slice(position))) return index + 1;
    const viaFull = query.startsWith(syllable, position) ? step(index + 1, position + syllable.length) : -1;
    if (viaFull >= 0) return viaFull;
    const viaInitial = query[position] === syllable[0] ? step(index + 1, position + 1) : -1;
    if (viaInitial >= 0) return viaInitial;
    failed.add(state);
    return -1;
  };
  return step(from, 0);
}

/**
 * 拼音只从某个汉字的开头起算：j 能找到“文件”（jiàn），找不到“日期”；不会从英文单词中间起步再跨进汉字。
 * `runStartsOnly` 用于看不见的别名，只认从一段汉字的第一个字起的命中。
 */
function matchPinyin(runs: readonly PinyinRun[], query: string, runStartsOnly: boolean): SearchMatchRange | null {
  for (const run of runs) {
    const lastStart = runStartsOnly ? 1 : run.length;
    for (let from = 0; from < lastStart; from += 1) {
      const end = matchRunFrom(run, from, query);
      if (end > from) return { start: run[from].start, end: run[end - 1].end };
    }
  }
  return null;
}

/** 一段已折叠的文字，拼音读音在第一次用到时才取，同一次搜索里多个词共用。 */
interface SearchTarget {
  readonly text: string;
  runs?: readonly PinyinRun[] | null;
}

function pinyinRunsOf(target: SearchTarget): readonly PinyinRun[] | null {
  if (target.runs === undefined) {
    target.runs = /\p{Script=Han}/u.test(target.text) ? readPinyinRuns(target.text) : [];
  }
  return target.runs;
}

/** 只筛选时不收集区间。未命中返回 0，调用方会丢弃未完成的子序列。 */
function scoreWord(
  target: SearchTarget,
  word: string,
  options: SearchMatchOptions,
  ranges?: SearchMatchRange[],
): number {
  const { text } = target;
  const start = text.indexOf(word);
  if (start >= 0) {
    ranges?.push({ start, end: start + word.length });
    if (text === word) return SEARCH_MATCH_SCORE.exact;
    return start === 0 ? SEARCH_MATCH_SCORE.prefix : SEARCH_MATCH_SCORE.substring;
  }

  const query = pinyinQuery(word);
  const runs = query ? pinyinRunsOf(target) : null;
  const pinyinHit = query && runs ? matchPinyin(runs, query, false) : null;
  if (pinyinHit) {
    ranges?.push(pinyinHit);
    return SEARCH_MATCH_SCORE.pinyin;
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

/** 转小写可能展开字符（İ），把折叠后文本里的区间换回原文下标。 */
function originalRange(text: string, range: SearchMatchRange): SearchMatchRange {
  let start = 0;
  let end = 0;
  let offset = 0;
  for (const char of text) {
    offset += char.toLowerCase().length;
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

  const target: SearchTarget = { text: foldText(text) };
  const shifted = target.text.length !== text.length;
  const ranges: SearchMatchRange[] = [];
  let score: number = SEARCH_MATCH_SCORE.exact;
  for (const word of words) {
    const hits: SearchMatchRange[] = [];
    const wordScore = scoreWord(target, word, options, hits);
    if (!wordScore) return null;
    score = Math.min(score, wordScore);
    for (const hit of hits) ranges.push(shifted ? originalRange(text, hit) : hit);
  }
  return { score, ranges: mergeRanges(ranges) };
}

interface FoldedAlias extends SearchTarget {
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

  const query = pinyinQuery(word);
  const runs = query ? pinyinRunsOf(alias) : null;
  if (query && runs && matchPinyin(runs, query, true)) return SEARCH_MATCH_SCORE.pinyin;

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
 * 每个词可以命中不同字段，空查询保留全部候选。拼音读音表按需加载，见 `loadSearchPinyin`。
 */
export function matchesSearchQuery(fields: readonly string[], query: string, options: SearchFilterOptions = {}): boolean {
  const words = queryWords(query);
  if (words.length === 0) return true;
  const targets: SearchTarget[] = fields.map(field => ({ text: foldText(field) }));
  const aliases = (options.aliases ?? []).map(foldAlias);
  return words.every(word =>
    targets.some(target => scoreWord(target, word, options) > 0)
    || aliases.some(alias => scoreAlias(alias, word, options) > 0)
  );
}
