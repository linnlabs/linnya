import type { SlideRenderModel } from '../../../types/render';
import {
  logSlidesVerbose,
  warnSlides,
} from '../../../shared/diagnosticLogging';
import {
  RenderImageResourceError,
  type ImageResourceFailureMode,
  type LoadedRenderImage,
  type SlideImageDisplay,
  type SlideImageResourceMap,
  type SlideImageResourceTarget,
} from '../definitions/renderImageResource';
import { collectSlideImageResourceTargets } from '../functions/collectSlideImageResourceTargets';
import {
  sharedRenderImageResourceRegistry,
  type RenderImageResourceRegistry,
} from './renderImageResourceRegistry';
import { summarizeRenderableImageSource } from '../../../services/renderAssetSource';

export interface LoadSlideImageResourcesOptions {
  display?: SlideImageDisplay;
  failureMode?: ImageResourceFailureMode;
  signal?: AbortSignal;
  registry?: RenderImageResourceRegistry;
}

export async function loadSlideImageResources(
  slide: SlideRenderModel,
  options: LoadSlideImageResourcesOptions = {},
): Promise<SlideImageResourceMap> {
  return await loadImageResourceTargets(
    collectSlideImageResourceTargets(slide, options.display),
    options,
  );
}

export async function loadImageResourceTargets(
  targets: readonly SlideImageResourceTarget[],
  options: LoadSlideImageResourcesOptions = {},
): Promise<SlideImageResourceMap> {
  options.signal?.throwIfAborted();
  const registry = options.registry ?? sharedRenderImageResourceRegistry;
  const entries = await Promise.all(targets.map(target => loadTarget(
    target,
    registry,
    options.failureMode ?? 'omit',
    options.signal,
  )));
  const images = new Map<string, LoadedRenderImage>();
  for (const entry of entries) {
    if (entry) {
      images.set(entry.key, entry.image);
    }
  }
  return images;
}

async function loadTarget(
  target: SlideImageResourceTarget,
  registry: RenderImageResourceRegistry,
  failureMode: ImageResourceFailureMode,
  signal?: AbortSignal,
): Promise<{ key: string; image: LoadedRenderImage } | null> {
  try {
    logSlidesVerbose('RenderImageResources', 'load target', {
      key: target.key,
      source: summarizeRenderableImageSource(target.source),
    });
    let image = await registry.load(target.source, signal, target.tier);
    const source = target.source;
    if (target.rotatedUpgrade && typeof source !== 'string' && source.type === 'managed'
      && (source.width > source.height) !== (image.naturalWidth > image.naturalHeight)) {
      // 快照只需台账。实际解码证实 EXIF 交换横竖轴时，才补取裁剪所需的像素。
      try {
        image = await registry.load(source, signal, target.rotatedUpgrade);
      } catch (error) {
        signal?.throwIfAborted();
        // 已解码的这一档仍完整可画；高档暂不可用时保留它。
        warnSlides('RenderImageResources', '竖拍图片高清档未就绪', { key: target.key, error });
      }
    }
    return { key: target.key, image };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    warnSlides('RenderImageResources', '页面图片资源加载失败', {
      key: target.key,
      source: summarizeRenderableImageSource(target.source),
      error,
    });
    if (failureMode === 'reject') {
      throw new RenderImageResourceError(target.key);
    }
    return null;
  }
}
