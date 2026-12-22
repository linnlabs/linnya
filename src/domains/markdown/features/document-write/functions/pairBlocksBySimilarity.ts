import type { BlockMatch } from '../../../shared/functions/alignUnchangedBlocks';

/** 相似度取整到百万分之一。浮点误差会让本应打平的两种配法分出高下，配对就不再稳定。 */
const SIMILARITY_SCALE = 1_000_000;

/** 相邻两字作为比较单位，不依赖分词，中英文同样适用；只有一个字时用它自己。返回组合编号到出现次数。 */
function countCharacterPairs(text: string): ReadonlyMap<number, number> {
  const counts = new Map<number, number>();
  if (text.length === 1) return counts.set(text.charCodeAt(0), 1);
  for (let index = 1; index < text.length; index += 1) {
    const pair = text.charCodeAt(index - 1) * 0x10000 + text.charCodeAt(index);
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

function countUnits(text: string): number {
  return text.length > 1 ? text.length - 1 : text.length;
}

/** 某个组合出现在较多一侧的哪些段落里，按段落下标递增。 */
interface PairOccurrences {
  readonly blocks: number[];
  readonly counts: number[];
  /** 第一个不早于当前窄带起点的位置。窄带逐段前移，它只减不增。 */
  start: number;
}

function indexCharacterPairs(texts: readonly string[]): ReadonlyMap<number, PairOccurrences> {
  const occurrences = new Map<number, PairOccurrences>();
  texts.forEach((text, block) => {
    for (const [pair, count] of countCharacterPairs(text)) {
      let entry = occurrences.get(pair);
      if (!entry) {
        entry = { blocks: [], counts: [], start: 0 };
        occurrences.set(pair, entry);
      }
      entry.blocks.push(block);
      entry.counts.push(count);
      entry.start = entry.blocks.length;
    }
  });
  return occurrences;
}

/**
 * 段落数不同时，决定多出来的是哪几段：配出较少一侧的全部段落，保持先后顺序，让文字相似度的总和最大。
 * 相似度是相邻两字的重合比例。总和相同时取位置最靠前的配法，全部不像时就等于按位置配对。
 *
 * 保持顺序意味着较少一侧的第 i 段只可能对应另一侧的第 i 到 i + 差额 段，只计算这条窄带；
 * 带内再按组合查出现位置，只累计真正重合的部分。代价最大的是一侧恰为另一侧两倍的情况。
 */
export function pairBlocksBySimilarity(
  sources: readonly string[],
  targets: readonly string[],
): BlockMatch[] {
  const sourceIsShorter = sources.length <= targets.length;
  const shorter = sourceIsShorter ? sources : targets;
  const longer = sourceIsShorter ? targets : sources;
  const width = longer.length - shorter.length + 1;
  const occurrences = indexCharacterPairs(longer);
  const longerUnits = longer.map(countUnits);

  // best[offset]：从当前段到末尾，错位量不小于 offset 时的最大相似度总和。自后向前逐段更新，只留一行。
  const best = new Float64Array(width);
  const pairsHere = new Uint8Array(shorter.length * width);
  const shared = new Uint32Array(width);
  for (let row = shorter.length - 1; row >= 0; row -= 1) {
    shared.fill(0);
    for (const [pair, count] of countCharacterPairs(shorter[row])) {
      const entry = occurrences.get(pair);
      if (!entry) continue;
      const { blocks, counts } = entry;
      while (entry.start > 0 && blocks[entry.start - 1] >= row) entry.start -= 1;
      for (let index = entry.start; index < blocks.length && blocks[index] < row + width; index += 1) {
        shared[blocks[index] - row] += Math.min(count, counts[index]);
      }
    }
    const units = countUnits(shorter[row]);
    for (let offset = width - 1; offset >= 0; offset -= 1) {
      // 没有重合时直接记零，也避开两段都为空时的零除。
      const similarity = shared[offset] === 0 ? 0
        : Math.round((2 * shared[offset] * SIMILARITY_SCALE) / (units + longerUnits[row + offset]));
      const paired = best[offset] + similarity;
      const skipped = offset + 1 < width ? best[offset + 1] : -1;
      // 打平时取较小的错位量，也就是位置靠前的配法。
      if (paired >= skipped) pairsHere[row * width + offset] = 1;
      best[offset] = Math.max(paired, skipped);
    }
  }

  const matches: BlockMatch[] = [];
  let offset = 0;
  for (let row = 0; row < shorter.length; row += 1) {
    while (pairsHere[row * width + offset] === 0) offset += 1;
    matches.push(sourceIsShorter ? { source: row, target: row + offset } : { source: row + offset, target: row });
  }
  return matches;
}
