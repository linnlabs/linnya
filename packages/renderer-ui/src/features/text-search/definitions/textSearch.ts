/** 命中的一段原文：`start` 含、`end` 不含，下标对应传入的原文，可直接用来高亮。 */
export interface SearchMatchRange {
  readonly start: number;
  readonly end: number;
}

export interface SearchTextMatch {
  /** 相关度，越大越相关。只用于同一个搜索词下的结果互相比较排序，不是对外承诺的固定数值。 */
  readonly score: number;
  /** 已按位置排序，重叠或相邻的命中合并成一段高亮。 */
  readonly ranges: readonly SearchMatchRange[];
}

export interface SearchMatchOptions {
  /**
   * 字符按顺序出现但不连续也算命中，例如 `cblk` 命中 `codeBlock`。
   * 只适合几十项以内、项名是英文标识的短菜单；长列表里会带出大量不相关的项，所以默认关闭。
   */
  readonly subsequence?: boolean;
}

/**
 * 各种命中方式的相关度档位，越像用户想要的越高。
 * 多个词的搜索取最弱那个词的档位：每个词都要命中，整体只和最勉强的那个一样好。
 */
export const SEARCH_MATCH_SCORE = Object.freeze({
  exact: 5,
  prefix: 4,
  substring: 3,
  pinyin: 2,
  subsequence: 1,
});
