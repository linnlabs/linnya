import type { DeckSpec, SlideEntry } from '@plugin/slides/shared';

/** 比较两版页面时一页的身份与内容。 */
export interface PresentationPageFingerprint {
  /** 决定画面的内容；两版里相同就是同一张画面。 */
  readonly content: string;
  /** 源码里写的 slideKey；没有写时为 undefined，不用页号代替。 */
  readonly slideKey: string | undefined;
}

export function presentationPageFingerprints(deckSpec: DeckSpec): readonly PresentationPageFingerprint[] {
  return deckSpec.slides.map(slide => ({
    content: JSON.stringify(visualContent(slide.spec)),
    slideKey: readSlideKey(slide),
  }));
}

function readSlideKey(slide: SlideEntry): string | undefined {
  for (const element of slide.spec.elements) {
    const ref = element._authoringRef ?? element._authoringAncestorRefs?.[0];
    if (ref) return ref.slideKey;
  }
  return undefined;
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

/**
 * 只留下决定画面的内容。
 *
 * 整页规格不能直接序列化：编辑身份、源码行号和带页序的布局节点编号会随前面的源码增减而变，
 * 源码开头多一行，后面每页都会被说成“改了”。元素的最终位置已在 position 里，去掉布局重放数据不会漏掉移动。
 */
export function visualContent(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter(item => !isPageNumber(item)).map(visualContent);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !NON_VISUAL_KEYS.has(key))
    .map(([key, child]) => [key, visualContent(child)]));
}

/** 插页后面的页只有页码变，不算改动；从 9 到 10 连宽度和位置都会变，所以整个元素不比较。 */
export function isPageNumber(value: unknown): boolean {
  return isRecord(value) && value._semanticRole === 'page-number';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
