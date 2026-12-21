import type { RenderBox, RenderNode, SlideRenderModel } from '@plugin/slides/shared';
import type {
  PresentationComparedPage,
  PresentationComparisonMark,
  PresentationPageComparison,
} from '@plugin/slides/shared/presentationVersionComparison';
import type { PresentationPageDifference } from './comparePresentationPages';

/** 这一侧需要出图的页（下标从 0 起），按页序。 */
export function comparedPageIndexes(
  differences: readonly PresentationPageDifference[],
  side: 'before' | 'after',
): readonly number[] {
  const indexes = differences.flatMap(row => {
    if (row.kind === 'changed') return [row[side]];
    if (row.kind === 'removed' && side === 'before') return [row.before];
    return row.kind === 'added' && side === 'after' ? [row.after] : [];
  });
  return indexes.sort((left, right) => left - right);
}

/**
 * 把渲染好的页面接到逐页对应关系上，下标换成从 1 起的页码。
 *
 * 圈的位置取渲染结果而不是编译结果：文字框在渲染时会按真实折行长高，用编译时的位置会圈漏后几行。
 */
export function attachComparedSlides(
  differences: readonly PresentationPageDifference[],
  beforeSlides: ReadonlyMap<number, SlideRenderModel>,
  afterSlides: ReadonlyMap<number, SlideRenderModel>,
): readonly PresentationPageComparison[] {
  const page = (
    slides: ReadonlyMap<number, SlideRenderModel>,
    index: number,
    elements: readonly number[],
  ): PresentationComparedPage => {
    const slide = slides.get(index);
    if (!slide) throw new Error(`Compared slide ${index + 1} was not rendered`);
    return { pageNumber: index + 1, slide, marks: elements.map(element => markElement(slide, element)) };
  };
  return differences.map((row): PresentationPageComparison => {
    switch (row.kind) {
      case 'changed':
        return {
          kind: 'changed',
          scope: row.scope,
          before: page(beforeSlides, row.before, row.beforeElements),
          after: page(afterSlides, row.after, row.afterElements),
        };
      case 'added': return { kind: 'added', after: page(afterSlides, row.after, []) };
      case 'removed': return { kind: 'removed', before: page(beforeSlides, row.before, []) };
      default: return { kind: row.kind, beforePageNumber: row.before + 1, afterPageNumber: row.after + 1 };
    }
  });
}

/** 页面上每个顶层元素渲染成一个节点，节点的 zIndex 就是元素在本页里的下标。 */
function markElement(slide: SlideRenderModel, element: number): PresentationComparisonMark {
  const node = slide.elements.find(candidate => candidate.zIndex === element);
  if (!node) throw new Error(`Element ${element} of compared slide ${slide.slideId} was not rendered`);
  const { x, y, w, h } = visibleBox(node);
  return { x, y, w, h, ...(node.rotation ? { rotate: node.rotation } : {}) };
}

/**
 * 纯文字圈到首行顶、末行底，不含文本框上下内边距：上下排得紧的文字，内边距会伸进相邻那段，框线就压在别的字上。
 * 竖排和旋转的文字用整个文本框：前者的行坐标是另一套方向，后者绕文本框中心转，收窄后中心会偏。
 */
function visibleBox(node: RenderNode): Omit<RenderBox, 'unit'> {
  const lines = node.kind === 'text' && !node.writingMode && !node.rotation ? node.layout?.lines ?? [] : [];
  const first = lines[0];
  const last = lines[lines.length - 1];
  if (node.kind !== 'text' || !first || !last) return node.box;
  return { ...node.box, y: node.box.y + (node.padding?.top ?? 0) + first.y, h: last.y + last.height - first.y };
}
