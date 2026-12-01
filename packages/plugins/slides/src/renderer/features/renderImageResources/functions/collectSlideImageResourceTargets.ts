import type { RenderNode, SlideRenderModel } from '../../../types/render';
import type { DocumentDisplayImageTier } from '@app/schemas';
import { resolveImageFitGeometry } from '@plugin/slides/shared/render-geometry';
import type { ImageRenderNode, ManagedRenderImage } from '@plugin/slides/shared/renderModel';
import type { SlideImageDisplay, SlideImageResourceTarget } from '../definitions/renderImageResource';
import { svgGraphicDataUri } from '../../svgGraphicRendering';
import { formulaDataUri } from '../../formulaRendering';

export const SLIDE_BACKGROUND_IMAGE_RESOURCE_KEY = '__slide-background__';

/**
 * 只收集当前页面真实可见的图片。group 递归规则集中在这里，避免主舞台与
 * 离屏栅格分别维护一套资源发现逻辑。
 */
export function collectSlideImageResourceTargets(
  slide: SlideRenderModel,
  display?: SlideImageDisplay,
): SlideImageResourceTarget[] {
  const targets: SlideImageResourceTarget[] = [];
  const background = slide.background.managedImage;
  if (background) {
    targets.push(managedTarget(SLIDE_BACKGROUND_IMAGE_RESOURCE_KEY, background, display,
      display?.slideWidth ?? 0, display?.slideHeight ?? 0));
  } else if (slide.background.imageSrc) {
    targets.push({
      key: SLIDE_BACKGROUND_IMAGE_RESOURCE_KEY,
      source: slide.background.imageSrc,
    });
  }

  collectNodeImageTargets(slide.elements, targets, display);
  return targets;
}

function collectNodeImageTargets(
  nodes: readonly RenderNode[],
  targets: SlideImageResourceTarget[],
  display?: SlideImageDisplay,
): void {
  for (const node of nodes) {
    if (node.visible === false) {
      continue;
    }

    if (node.kind === 'image') {
      targets.push(node.assetRef.type === 'managed'
        ? managedTarget(node.id, node.assetRef, display, node.box.w, node.box.h, node)
        : { key: node.id, source: node.assetRef });
      continue;
    }

    if (node.kind === 'text') {
      for (const run of node.paragraphs.flatMap((paragraph) => paragraph.runs)) {
        if ('text' in run) continue;
        targets.push({
          key: `formula:${run.projection.contentHash}`,
          source: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(run.projection.canonicalSvg)}`,
        });
      }
      continue;
    }

    if (node.kind === 'svgGraphic') {
      targets.push({
        key: node.id,
        source: svgGraphicDataUri(node),
      });
      continue;
    }

    if (node.kind === 'formula') {
      targets.push({ key: node.id, source: formulaDataUri(node) });
      continue;
    }

    if (node.kind === 'group') {
      collectNodeImageTargets(node.children, targets, display);
    }
  }
}

/** 缩略图用最低档；舞台按实际可见的原图区域计算像素，裁剪与 cover 仍能放大看清。 */
function managedTarget(key: string, image: ManagedRenderImage, display: SlideImageDisplay | undefined,
  width: number, height: number, node?: ImageRenderNode): SlideImageResourceTarget {
  if (!display) return { key, source: image, tier: 512 };
  const tier = selectTier(image.width, image.height, display, width, height, node);
  const target: SlideImageResourceTarget = { key, source: image, tier };
  if (tier !== 'original' && image.width !== image.height) {
    const rotated = selectTier(image.height, image.width, display, width, height, node);
    if (rotated === 'original' || rotated > tier) target.rotatedUpgrade = rotated;
  }
  return target;
}

function selectTier(naturalWidth: number, naturalHeight: number, display: SlideImageDisplay,
  width: number, height: number, node?: ImageRenderNode): DocumentDisplayImageTier {
  const { source, destination } = resolveImageFitGeometry({
    naturalWidth, naturalHeight, boxWidth: width, boxHeight: height,
    fitMode: node?.fitMode ?? 'stretch', crop: node?.crop, focus: node?.focus,
  });
  const longEdge = Math.max(naturalWidth, naturalHeight);
  const needed = longEdge * display.pixelsPerInch * Math.max(
    width * destination.width / (source.width * naturalWidth),
    height * destination.height / (source.height * naturalHeight),
  );
  const tier = ([512, 1024, 2048, 4096] as const).find(edge => edge >= needed);
  return tier && tier < longEdge ? tier : 'original';
}
