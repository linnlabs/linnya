import {
  alignUnchangedBlocks,
  longestOrderedMatches,
  type BlockMatch,
} from '../../../shared/functions/alignUnchangedBlocks';
import { pairBlocksBySimilarity } from './pairBlocksBySimilarity';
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

/** 对齐一侧的段落。key 判断是否同文，body 只用于比较相似度。 */
export interface AlignableBlock {
  readonly key: string;
  readonly body: string;
}

/** 先匹配没有改动的段落，再在剩下的空隙里按批注编号配对。 */
function matchKnownBlocks(
  sources: readonly string[],
  targets: readonly string[],
  identified: ReadonlyMap<number, number>,
): BlockMatch[] {
  // 同文匹配优先：批注注释被挪到另一段原文后面时，那一段仍是它自己，不能因为一条注释被当成别的段落改写。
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

/**
 * 给目标段落认领原有段落，返回按顺序排列的完整配对；没有配上的来源是删除，没有配上的目标是新增。
 *
 * 同文与批注编号都认不出的段落落在空隙里：两侧段落数相同时逐段对应，视为各自改写；
 * 段落数不同时说明有增删，按文字相似度决定多出来的是哪几段，否则顺手改过的相邻段会被显示成整段改写。
 */
export function alignMarkdownBlocks(
  sources: readonly AlignableBlock[],
  targets: readonly AlignableBlock[],
  identified: ReadonlyMap<number, number>,
): BlockMatch[] {
  const known = matchKnownBlocks(sources.map(block => block.key), targets.map(block => block.key), identified);
  const result: BlockMatch[] = [];
  let source = 0;
  let target = 0;
  for (const match of [...known, { source: sources.length, target: targets.length }]) {
    const gapSources = sources.slice(source, match.source);
    const gapTargets = targets.slice(target, match.target);
    const inGap = gapSources.length === gapTargets.length
      ? gapSources.map((_, index) => ({ source: index, target: index }))
      : pairBlocksBySimilarity(gapSources.map(block => block.body), gapTargets.map(block => block.body));
    for (const pair of inGap) result.push({ source: source + pair.source, target: target + pair.target });
    if (match.source < sources.length) result.push(match);
    source = match.source + 1;
    target = match.target + 1;
  }
  return result;
}
