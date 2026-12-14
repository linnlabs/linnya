import { shallowRef } from 'vue';

/** 一个汉字在原文里的位置和它在所在词里的读音（不带声调，ü 写成 v）。 */
export interface PinyinChar {
  readonly start: number;
  readonly end: number;
  readonly syllable: string;
}

/** 原文里连续的一段汉字。拼音只在一段之内连着匹配，不跨过空格、英文或标点。 */
export type PinyinRun = readonly PinyinChar[];

type ReadPinyinRuns = (text: string) => readonly PinyinRun[];

/**
 * 读音表约 30 万字节，直接打进首屏会顶破 Renderer 入口体积预算，所以第一次需要拼音时才加载。
 * 放在 shallowRef 里：在 computed 中读取会登记依赖，加载完成后筛选结果自动按拼音重算。
 */
const reader = shallowRef<ReadPinyinRuns | null>(null);
let loading: Promise<void> | null = null;

/**
 * 菜单每敲一个字都会把同一批选项重新筛一遍，读音按原文缓存，不重复分词。
 * 选项文字是有限的一批；超过上限整表清空重来，不为它做淘汰顺序。
 */
const runsCache = new Map<string, readonly PinyinRun[]>();
const RUNS_CACHE_LIMIT = 2000;

/**
 * 按词取读音，而不是逐字列出全部读音：“日期”的“期”读 qī，不能因为它另有 jī 的读音就被 j 搜到；
 * “银行”“重复”“音乐”也要按词里的读音才能用 yinhang、chongfu、yinyue 搜到。
 */
async function createReader(): Promise<ReadPinyinRuns> {
  const { pinyin } = await import('pinyin-pro');
  return text => {
    const runs: PinyinChar[][] = [];
    let current: PinyinChar[] = [];
    let offset = 0;
    for (const char of pinyin(text, { type: 'all', toneType: 'none', v: true })) {
      const start = offset;
      offset += char.origin.length;
      if (char.isZh && char.pinyin) {
        current.push({ start, end: offset, syllable: char.pinyin });
      } else if (current.length > 0) {
        runs.push(current);
        current = [];
      }
    }
    if (current.length > 0) runs.push(current);
    return runs;
  };
}

/** 加载读音表。重复调用共用同一次加载；想让第一次输入就带拼音结果的调用方可以先等它。 */
export function loadSearchPinyin(): Promise<void> {
  loading ??= createReader().then(read => {
    reader.value = read;
  });
  return loading;
}

/**
 * 取出原文里各段汉字的读音。读音表还没加载时发起加载并返回 null，这一次只按原文匹配；
 * 在 computed 里调用的会在加载完成后自动重算，不在响应式环境里的调用方应先等 `loadSearchPinyin()`。
 */
export function readPinyinRuns(text: string): readonly PinyinRun[] | null {
  const read = reader.value;
  if (!read) {
    void loadSearchPinyin();
    return null;
  }
  const cached = runsCache.get(text);
  if (cached) return cached;
  if (runsCache.size >= RUNS_CACHE_LIMIT) runsCache.clear();
  const runs = read(text);
  runsCache.set(text, runs);
  return runs;
}
