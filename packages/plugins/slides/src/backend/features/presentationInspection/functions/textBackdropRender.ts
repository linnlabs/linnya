import { resolveShapeGeometry } from '@plugin/slides/shared/shapeGeometry';
import type { RenderSlideSize, SlideRenderModel, RenderNode } from '@plugin/slides/shared';
import {
  createAspectRatioSlideRasterProfile,
  SLIDE_RASTER_PIXELS_FORMAT,
  type SlideRasterProfile,
} from '@plugin/slides/shared/slideRasterization';

/**
 * 底图每英寸 48 像素：10pt 字的字形带约 5 像素高，足够求平均色；
 * 16:9 页面约 480×270，每张约 0.5 MB 像素，inspect 多画几页也不吃内存。
 */
const TEXT_BACKDROP_PIXELS_PER_INCH = 48;

/**
 * 只留文字下方的非文字层：要读的是“字下面是什么颜色”，字本身和别的字的笔画都不算底。
 * 只看顶层节点：组合整体按它的层序参与，组内文字不单独规划（见 planTextBackdropRenders）。
 */
export function buildTextBackdropSlide(slide: SlideRenderModel, belowZIndex: number): SlideRenderModel {
  return {
    ...slide,
    elements: slide.elements.flatMap((node): RenderNode[] => {
      if (node.kind === 'text') {
        if (!node.boxFill || node.zIndex > belowZIndex) return [];
        return [{ id: node.id, box: node.box, zIndex: node.zIndex, kind: 'shape', geometry: resolveShapeGeometry('rect'),
          fill: node.boxFill, rotation: node.rotation, opacity: node.opacity, visible: node.visible }];
      }
      return node.zIndex < belowZIndex && node.kind !== 'formula' ? [node] : [];
    }),
  };
}

export function createTextBackdropRasterProfile(
  slideSize: RenderSlideSize,
): SlideRasterProfile & { readonly format: 'rgba' } {
  return {
    ...createAspectRatioSlideRasterProfile({
      id: 'inspect-text-backdrop',
      slideSize,
      viewportWidthPx: Math.max(1, Math.round(slideSize.width * TEXT_BACKDROP_PIXELS_PER_INCH)),
      pixelRatio: 1,
    }),
    format: SLIDE_RASTER_PIXELS_FORMAT,
  };
}
