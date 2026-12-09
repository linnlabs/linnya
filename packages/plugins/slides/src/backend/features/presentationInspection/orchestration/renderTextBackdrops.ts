import type { HiddenWorkerUnavailableError } from '@linnya/plugin-host-contract/backend/hiddenWorkerRuntime';
import type { PresentationRenderModel } from '@plugin/slides/shared';
import { planTextBackdropRenders } from '../../../engine/quality/aesthetic/textContrast';
import type {
  TextBackdropRaster,
  TextBackdropRasters,
} from '../../../engine/quality/definitions';
import { renderModelToLintInfo } from '../../../engine/quality/renderModelToLintInfo';
import {
  SlidesPageRasterizationError,
  type PresentationPagePixels,
  type PresentationPagePixelsRequest,
} from '../../presentationPageRasterization';
import {
  buildTextBackdropSlide,
  createTextBackdropRasterProfile,
} from '../functions/textBackdropRender';

export interface TextBackdropSkippedEvent {
  readonly slideNumber: number;
  /** 这一页因此没判对比度的文字数；环境不能渲染时是余下各页的合计 */
  readonly textCount: number;
  readonly reason: 'resource_load_failed' | 'hidden_worker_unavailable';
}

export interface TextBackdropRenderingDeps {
  /** 与截图、导出同一套页面光栅化，只是交回像素。 */
  readonly renderPagePixels: (request: PresentationPagePixelsRequest) => Promise<PresentationPagePixels>;
  readonly reportSkipped: (event: TextBackdropSkippedEvent) => void;
}

/**
 * 给压在照片、磨砂底图、图表上的文字画底图：quality 规划画哪几张，这里逐张交给页面光栅化。
 *
 * 两种情况跳过、上面的字不判对比度，并记一条原因，不能为一项次要检查让整次 inspect 失败：
 * - 图片资源读不到（文件已删、远程地址）：截图同样画不出来，这一张跳过，其余照画；
 * - 宿主没有 Chromium（无头 CLI、测试进程）：后面每张都画不了，记一次后停止。
 * 其他失败照常抛出，不掩盖渲染故障。
 */
export async function renderTextBackdrops(
  renderModel: PresentationRenderModel,
  deps: TextBackdropRenderingDeps,
): Promise<TextBackdropRasters> {
  const rasters = new Map<string, TextBackdropRaster>();
  const plans = planTextBackdropRenders(renderModelToLintInfo(renderModel));
  for (const [index, plan] of plans.entries()) {
    const slide = renderModel.slides.find((candidate) => candidate.index + 1 === plan.slideNumber);
    if (!slide) throw new Error(`Text backdrop plan refers to a missing slide: ${plan.slideNumber}`);
    let pixels: PresentationPagePixels;
    try {
      // 选页后的 RenderModel 只含部分页面；光栅化按数组位置取页，所以单独给它一份只有这一页的模型。
      pixels = await deps.renderPagePixels({
        source: { renderModel: { ...renderModel, slides: [buildTextBackdropSlide(slide, plan.belowZIndex)] } },
        slideNumber: 1,
        profile: createTextBackdropRasterProfile(renderModel.slideSize),
      });
    } catch (error) {
      if (error instanceof SlidesPageRasterizationError && error.code === 'slides.page-raster.resource_load_failed') {
        deps.reportSkipped({ slideNumber: plan.slideNumber, textCount: plan.textNodeIds.length, reason: 'resource_load_failed' });
        continue;
      }
      if (isHiddenWorkerUnavailable(error)) {
        const textCount = plans.slice(index).reduce((sum, remaining) => sum + remaining.textNodeIds.length, 0);
        deps.reportSkipped({ slideNumber: plan.slideNumber, textCount, reason: 'hidden_worker_unavailable' });
        break;
      }
      throw error;
    }
    const raster: TextBackdropRaster = { widthPx: pixels.widthPx, heightPx: pixels.heightPx, rgba: pixels.rgba };
    for (const textNodeId of plan.textNodeIds) rasters.set(textNodeId, raster);
  }
  return rasters;
}

function isHiddenWorkerUnavailable(error: unknown): boolean {
  const unavailable: HiddenWorkerUnavailableError['code'] = 'hidden_worker_unavailable';
  return error instanceof Error && 'code' in error && error.code === unavailable;
}
