import {
  alignUnchangedBlocks,
  longestOrderedMatches,
  type BlockMatch,
} from '../../../shared/functions/alignUnchangedBlocks';
import type { FlattenedMarkdownBlock } from '../../../shared';
import type { PlannedMarkdownAnnotationComment } from '../../normalization';

/**
 * 目标段落带着已知编号的批注注释，就说明它是原来持有这条批注的那一段。
 * 一段同时带着几段的批注（合并段落，或只删了文字、留下注释）时说不清是哪一段，编号不参与配对。
 */
export function identifyBlocksByAnnotation(
  baseline: readonly FlattenedMarkdownBlock[],
  comments: readonly PlannedMarkdownAnnotationComment[],
): ReadonlyMap<number, number> {
  const ownerByAnnotationId = new Map<string, number>();
  baseline.forEach((block, source) => {
    for (const annotation of block.annotations ?? []) ownerByAnnotationId.set(annotation.id, source);
  });
  const ownersByTarget = new Map<number, Set<number>>();
  for (const { parsed, targetBlockIndex } of comments) {
    const owner = parsed.kind === 'canonical' ? ownerByAnnotationId.get(parsed.annotation.id) : undefined;
    if (owner === undefined) continue;
    const owners = ownersByTarget.get(targetBlockIndex);
    if (owners) owners.add(owner);
    else ownersByTarget.set(targetBlockIndex, new Set([owner]));
  }
  const identified = new Map<number, number>();
  // 注释按出现顺序收集，目标下标已递增；配对依赖这个顺序。
  for (const [target, owners] of ownersByTarget) {
    const [owner] = owners;
    if (owners.size === 1 && owner !== undefined) identified.set(target, owner);
  }
  return identified;
}

/**
 * 先匹配没有改动的段落，再在剩下的空隙里按批注编号配对；其余由调用方按位置处理。
 *
 * 同文匹配优先：批注注释被挪到另一段原文后面时，那一段仍是它自己，不能因为一条注释被当成别的段落改写。
 */
export function alignMarkdownBlocks(
  sources: readonly string[],
  targets: readonly string[],
  identified: ReadonlyMap<number, number>,
): BlockMatch[] {
  const unchanged = alignUnchangedBlocks(sources, targets, identified);
  const pairs = [...identified].map(([target, source]) => ({ source, target }));
  const result: BlockMatch[] = [];
  let nextPair = 0;
  let previousSource = -1;
  for (const match of [...unchanged, { source: sources.length, target: targets.length }]) {
    const inGap: BlockMatch[] = [];
    for (; nextPair < pairs.length; nextPair += 1) {
      const pair = pairs[nextPair];
      if (!pair || pair.target >= match.target) break;
      if (pair.source > previousSource && pair.source < match.source) inGap.push(pair);
    }
    // 目标下标等于本次匹配的编号已由同文匹配决定。
    if (pairs[nextPair]?.target === match.target) nextPair += 1;
    result.push(...longestOrderedMatches(inGap));
    if (match.source < sources.length) result.push(match);
    previousSource = match.source;
  }
  return result;
}
