export interface BlockMatch {
  readonly source: number;
  readonly target: number;
}

/**
 * 按出现次序匹配相同段落，再取保持文档顺序的最长子序列。
 * 重复段落始终先匹配较早的同文段落；不把文本当成块身份，也不因首部插入而平移旧块身份。
 * O(N log N) 的对齐保留大文档能力；重排暂以删除/新增呈现，不伪造 move 修订。
 *
 * identified 给出调用方已知的“目标下标 → 来源下标”。它只在同文段落之间决定配给哪一段，不让异文段落成为匹配。
 */
export function alignUnchangedBlocks(
  sources: readonly string[],
  targets: readonly string[],
  identified: ReadonlyMap<number, number> = new Map(),
): BlockMatch[] {
  const claimed = new Map([...identified].filter(([target, source]) => sources[source] === targets[target]));
  const claimedSources = new Set(claimed.values());
  const positions = new Map<string, number[]>();
  sources.forEach((text, source) => {
    if (claimedSources.has(source)) return;
    const list = positions.get(text) ?? [];
    list.push(source);
    positions.set(text, list);
  });
  const occurrences = new Map<string, number>();
  const matches: BlockMatch[] = [];
  targets.forEach((text, target) => {
    const known = claimed.get(target);
    if (known !== undefined) {
      matches.push({ source: known, target });
      return;
    }
    const occurrence = occurrences.get(text) ?? 0;
    occurrences.set(text, occurrence + 1);
    const source = positions.get(text)?.[occurrence];
    if (source !== undefined) matches.push({ source, target });
  });
  return longestOrderedMatches(matches);
}

/** 输入按 target 递增；取 source 也递增的最长子序列，写入计划不表达交叉移动。 */
export function longestOrderedMatches(matches: readonly BlockMatch[]): BlockMatch[] {
  const tails: number[] = [];
  const predecessors: number[] = [];
  matches.forEach((match, index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const tailIndex = tails[middle];
      const tail = tailIndex === undefined ? undefined : matches[tailIndex];
      if (tail && tail.source < match.source) low = middle + 1;
      else high = middle;
    }
    predecessors[index] = low > 0 ? (tails[low - 1] ?? -1) : -1;
    tails[low] = index;
  });
  const aligned: BlockMatch[] = [];
  let index = tails[tails.length - 1] ?? -1;
  while (index >= 0) {
    const match = matches[index];
    if (!match) throw new Error('Invalid Markdown block alignment');
    aligned.push(match);
    index = predecessors[index] ?? -1;
  }
  return aligned.reverse();
}
