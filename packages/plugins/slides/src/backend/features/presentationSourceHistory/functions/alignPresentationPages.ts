import type { PresentationPageFingerprint } from './presentationPageContent';

/** 两版页面的对应关系，下标从 0 起。 */
export type PresentationPageAlignment =
  | { readonly kind: 'same' | 'moved'; readonly before: number; readonly after: number }
  | { readonly kind: 'changed'; readonly before: number; readonly after: number }
  | { readonly kind: 'added'; readonly after: number }
  | { readonly kind: 'removed'; readonly before: number };

/**
 * 找出新版每一页对应旧版哪一页，按新版页序排列；删掉的页排在它后面第一个没变的页之前。
 *
 * 依次用四条依据，前面的更可靠：
 * 1. 内容相同且前后次序没变的页原样保留；
 * 2. 剩下内容相同的是换了位置；
 * 3. 剩下 slideKey 相同的是改过的同一页，前面插了页或挪了位置也认得出；
 * 4. 夹在同样两页之间的剩余页按顺序两两配成“改了”。最常见的是原位改写，配成一对比说成删一页加一页更接近实情；
 *    改得面目全非的页也会这样配，是有意的近似。
 */
export function alignPresentationPages(
  before: readonly PresentationPageFingerprint[],
  after: readonly PresentationPageFingerprint[],
): readonly PresentationPageAlignment[] {
  const matched = new Map<number, Extract<PresentationPageAlignment, { before: number; after: number }>>();
  const usedBefore = new Set<number>();
  const link = (kind: 'same' | 'moved' | 'changed', beforeIndex: number, afterIndex: number): void => {
    matched.set(afterIndex, { kind, before: beforeIndex, after: afterIndex });
    usedBefore.add(beforeIndex);
  };
  const linkRemaining = (
    kind: 'moved' | 'changed',
    readKey: (page: PresentationPageFingerprint) => string | undefined,
  ): void => {
    const waiting = new Map<string, number[]>();
    before.forEach((page, index) => {
      const key = readKey(page);
      if (key === undefined || usedBefore.has(index)) return;
      waiting.set(key, [...(waiting.get(key) ?? []), index]);
    });
    after.forEach((page, index) => {
      const key = readKey(page);
      if (key === undefined || matched.has(index)) return;
      const partner = waiting.get(key)?.shift();
      if (partner !== undefined) link(kind, partner, index);
    });
  };

  const kept = longestCommonPagePairs(before, after);
  for (const [beforeIndex, afterIndex] of kept) link('same', beforeIndex, afterIndex);
  linkRemaining('moved', page => page.content);
  linkRemaining('changed', page => page.slideKey);

  // 哨兵：第一页之前和最后一页之后各算一处边界。
  let previous = { before: -1, after: -1 };
  const boundaries = [...matched.values()].filter(row => row.kind !== 'moved')
    .sort((left, right) => left.after - right.after);
  for (const next of [...boundaries, { before: before.length, after: after.length }]) {
    const waiting = indexesBetween(previous.before, next.before).filter(index => !usedBefore.has(index));
    for (const index of indexesBetween(previous.after, next.after)) {
      if (matched.has(index)) continue;
      const partner = waiting.shift();
      if (partner === undefined) break;
      link('changed', partner, index);
    }
    previous = next;
  }

  const rows: PresentationPageAlignment[] = after.map((_page, index) => matched.get(index) ?? { kind: 'added', after: index });
  before.forEach((_page, index) => {
    if (usedBefore.has(index)) return;
    const following = rows.findIndex(row => row.kind === 'same' && row.before > index);
    rows.splice(following === -1 ? rows.length : following, 0, { kind: 'removed', before: index });
  });
  return rows;
}

function indexesBetween(start: number, end: number): number[] {
  return Array.from({ length: Math.max(0, end - start - 1) }, (_value, offset) => start + 1 + offset);
}

/** 两版里原样保留的页，按位置升序给出 [旧版下标, 新版下标]。文稿页数是几十页量级，O(n·m) 足够。 */
function longestCommonPagePairs(
  before: readonly PresentationPageFingerprint[],
  after: readonly PresentationPageFingerprint[],
): readonly (readonly [number, number])[] {
  const width = after.length + 1;
  // lengths[i * width + j]：before[i..] 与 after[j..] 的最长公共子序列长度。
  const lengths = new Uint16Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] = before[i].content === after[j].content
        ? lengths[(i + 1) * width + j + 1] + 1
        : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }
  const pairs: (readonly [number, number])[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i].content === after[j].content) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}
