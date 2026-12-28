/**
 * imageSourceResolver — 异步图片来源归一化
 *
 * 在编译 (`DeckAssembler.assemble`) 和渲染模型 (`PptPresentationQueryService.getRenderModel`)
 * 两个入口前调用，把 authoring 图片来源交给注入 resolver 解析为已授权内容。
 *
 * 解析失败时抛错终止当前操作；不能在 engine 内静默保留路径或远程 URL。
 */

import type {
  DeckSpec,
  FreeformElement,
  ImageSourceInput,
  ImageSourceRef,
  StructuredElement,
} from '@plugin/slides/shared';
import { resolveSlideSizeInches } from '@plugin/slides/shared/deckSpec';
import type { ImageSourceResolveContext, ImageSourceResolverPort } from '../types.js';
import { resolveImageSourceRef } from './imageAssetResolver';

/**
 * 遍历 DeckSpec 所有图片来源并原地替换为 resolver 返回的已授权内容。
 */
export async function resolveImageSources(
  deckSpec: DeckSpec,
  sourceResolver: ImageSourceResolverPort,
  context?: ImageSourceResolveContext
): Promise<void> {
  const resolver = createBuildImageResolver(sourceResolver);
  const slideSize = resolveSlideSizeInches(deckSpec.layout);
  for (const entry of deckSpec.slides) {
    // 每页各自计数，报错能说“第 3 页第 2 幅 Brush”，作者不用逐幅删掉来定位。
    const slide: SlideTraversal = { slideNumber: entry.slideNumber, ordinals: new Map() };
    const bg = entry.spec.background;
    if (bg?.image) {
      bg.image = await resolveIfNeeded(
        bg.image,
        resolver,
        slide,
        withTargetSize(context, slideSize.width, slideSize.height),
      );
    }
    for (const el of entry.spec.elements) {
      await resolveElement(el, resolver, slide, context);
    }
  }
}

/** 单次构建共享同一文档及访问上下文；下一次打开、编辑或历史重放必须重新检查归属。 */
export function createBuildImageResolver(sourceResolver: ImageSourceResolverPort): ImageSourceResolverPort {
  const resolved = new Map<string, ImageSourceRef>();
  return {
    async resolveImageSource(source, context) {
      // Brush 的输出还取决于布局后的尺寸；普通照片在不同盒子里使用相同原图。
      const key = source.kind === 'brush_artwork'
        ? JSON.stringify([source, context?.targetSizeInches])
        : source.kind === 'data_uri'
          ? 'data_uri:' + source.dataUri
          : JSON.stringify(source);
      const previous = resolved.get(key);
      if (previous) return previous;
      const image = await sourceResolver.resolveImageSource(source, context);
      resolved.set(key, image);
      return image;
    },
  };
}

/** 当前页的页码，以及本页每类来源已经数到第几个。 */
interface SlideTraversal {
  readonly slideNumber: number;
  readonly ordinals: Map<ImageSourceRef['kind'], number>;
}

async function resolveElement(
  el: StructuredElement | FreeformElement,
  resolver: ImageSourceResolverPort,
  slide: SlideTraversal,
  context?: ImageSourceResolveContext
): Promise<void> {
  if (el.type === 'image' && el.src) {
    el.src = await resolveIfNeeded(
      el.src,
      resolver,
      slide,
      withTargetSize(context, el.position.w, el.position.h),
    );
    return;
  }
  if (el.type === 'group' && el.children) {
    for (const child of el.children) {
      await resolveElement(child, resolver, slide, context);
    }
  }
}

function withTargetSize(
  context: ImageSourceResolveContext | undefined,
  width: number,
  height: number,
): ImageSourceResolveContext {
  return {
    ...(context ?? {}),
    targetSizeInches: { width, height },
  };
}

async function resolveIfNeeded(
  source: ImageSourceInput,
  resolver: ImageSourceResolverPort,
  slide: SlideTraversal,
  context: ImageSourceResolveContext
): Promise<ImageSourceInput> {
  const ref = resolveImageSourceRef(source);
  const ordinalOfKind = (slide.ordinals.get(ref.kind) ?? 0) + 1;
  slide.ordinals.set(ref.kind, ordinalOfKind);
  return resolver.resolveImageSource(ref, {
    ...context,
    location: { slideNumber: slide.slideNumber, ordinalOfKind },
  });
}
