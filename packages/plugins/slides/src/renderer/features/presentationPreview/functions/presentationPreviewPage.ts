import type { PresentationRenderModel } from '@plugin/slides/shared/renderModel';

/**
 * 文稿更新后预览该停在哪一页：原来那一页还在就跟着它走（前面插入或删除了页也不会错位），
 * 它被删了就留在原位置，超出末尾退到最后一页。
 */
export function presentationPreviewPageAfterRefresh(
  previous: PresentationRenderModel | null,
  shownIndex: number,
  next: PresentationRenderModel
): number {
  const shownId = previous?.slides[shownIndex]?.slideId;
  const sameSlide =
    shownId === undefined ? -1 : next.slides.findIndex(slide => slide.slideId === shownId);
  if (sameSlide >= 0) return sameSlide;
  return Math.max(0, Math.min(shownIndex, next.slides.length - 1));
}
