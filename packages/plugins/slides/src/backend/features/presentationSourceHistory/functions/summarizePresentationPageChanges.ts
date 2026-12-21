import type { DocumentVersionChange } from '@app/schemas';
import type { DeckSpec } from '@plugin/slides/shared';

/**
 * 每页的比较键只含决定画面的内容，两版里画面相同的页键相同。
 *
 * 整页规格不能直接序列化：编辑身份、源码行号和带页序的布局节点编号会随前面的源码增减而变，
 * 源码开头多一行，后面每页都会被说成“改了”。元素的最终位置已在 position 里，去掉布局重放数据不会漏掉移动。
 */
export function presentationPageKeys(deckSpec: DeckSpec): readonly string[] {
  return deckSpec.slides.map(slide => JSON.stringify(visualContent(slide.spec)));
}

const NON_VISUAL_KEYS = new Set([
  'layoutReplay',
  '_authoringRef',
  '_authoringAncestorRefs',
  '_sourceSpan',
  '_layoutConstraintEvidence',
  '_semanticNodeId',
  '_overlayId',
  '_semanticRole',
]);

function visualContent(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter(item => !isPageNumber(item)).map(visualContent);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !NON_VISUAL_KEYS.has(key))
    .map(([key, child]) => [key, visualContent(child)]));
}

/** 插页后面的页只有页码变，不算改动；从 9 到 10 连宽度和位置都会变，所以整个元素不比较。 */
function isPageNumber(value: unknown): boolean {
  return isRecord(value) && value._semanticRole === 'page-number';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * 这一版相对上一版改了哪几页，页码按这一版的位置。
 *
 * 先按最长公共子序列找出两版里原样保留的页，它们把两版切成一段段对应的空档；同一段空档里
 * 新旧页按顺序两两配成“改了”，新版多出来的是“新增”，旧版多出来的计入“删了几页”。
 * 把空档里的页配对而不是一律算成删一页加一页，是因为用户和 Agent 最常见的是原位改写某页；
 * 改得面目全非的页也会被当成“改了”，这是有意的近似，界面只说改了哪几页，不展示逐页差异。
 * 页面都没变（只改了标题、主题，或源码改了但画面相同）时说成整体改动。
 */
export function summarizePresentationPageChanges(
  before: readonly string[],
  after: readonly string[],
): Extract<DocumentVersionChange, { kind: 'pages' | 'document' }> {
  const kept = longestCommonPagePairs(before, after);
  const changed: number[] = [];
  const added: number[] = [];
  let removedCount = 0;
  let beforeStart = 0;
  let afterStart = 0;
  // 末尾补一个哨兵，让最后一个保留页之后的空档按同样规则处理。
  for (const [beforeEnd, afterEnd] of [...kept, [before.length, after.length] as const]) {
    const removedHere = beforeEnd - beforeStart;
    const addedHere = afterEnd - afterStart;
    const paired = Math.min(removedHere, addedHere);
    for (let offset = 0; offset < addedHere; offset += 1) {
      (offset < paired ? changed : added).push(afterStart + offset + 1);
    }
    removedCount += removedHere - paired;
    beforeStart = beforeEnd + 1;
    afterStart = afterEnd + 1;
  }
  if (changed.length === 0 && added.length === 0 && removedCount === 0) return { kind: 'document' };
  return { kind: 'pages', changed, added, removedCount };
}

/** 两版里原样保留的页，按位置升序给出 [旧版下标, 新版下标]。文稿页数是几十页量级，O(n·m) 足够。 */
function longestCommonPagePairs(
  before: readonly string[],
  after: readonly string[],
): readonly (readonly [number, number])[] {
  const width = after.length + 1;
  // lengths[i * width + j]：before[i..] 与 after[j..] 的最长公共子序列长度。
  const lengths = new Uint16Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] = before[i] === after[j]
        ? lengths[(i + 1) * width + j + 1] + 1
        : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }
  const pairs: (readonly [number, number])[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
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
