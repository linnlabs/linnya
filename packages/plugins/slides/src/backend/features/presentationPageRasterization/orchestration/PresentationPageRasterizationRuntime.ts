import { randomUUID } from 'node:crypto';
import { inspectImageBytes } from '@plugin/backend/imageInspection';
import {
  isSlideRasterPixelSizeWithinBudget,
  resolveSlideRasterPixelSize,
  SLIDES_RASTER_MAX_OUTPUT_PIXELS,
  SlideRasterRequestError,
  type SlideRasterErrorCode,
  type SlideRasterProfile,
  type SlideRasterRequest,
  type SlideRasterResult,
} from '@plugin/slides/shared/slideRasterization';
import { invokeSlidesRasterWorker } from '../../slideRasterWorker/orchestration/invokeSlidesRasterWorker';
import {
  SlidesPageRasterizationError,
  type PresentationPagePixels,
  type PresentationPagePixelsRequest,
  type PresentationPageRasterizationOptions,
  type PresentationPageRasterRequest,
  type PresentationPageRasterSource,
  type PresentationPageRasterResult,
  type PresentationRasterizedPage,
} from '../definitions/presentationPageRasterization';
import { materializePresentationPage } from './materializePresentationPage';

export interface PresentationPageRasterizationRuntimeDeps {
  readonly invokeRasterWorker?: (
    request: SlideRasterRequest,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<SlideRasterResult>;
  readonly createRunId?: () => string;
}

export class PresentationPageRasterizationRuntime {
  private readonly invokeRasterWorker: NonNullable<
    PresentationPageRasterizationRuntimeDeps['invokeRasterWorker']
  >;
  private readonly createRunId: () => string;

  constructor(deps: PresentationPageRasterizationRuntimeDeps = {}) {
    this.invokeRasterWorker = deps.invokeRasterWorker ?? invokeSlidesRasterWorker;
    this.createRunId = deps.createRunId ?? randomUUID;
  }

  async render(
    request: PresentationPageRasterRequest,
    options: PresentationPageRasterizationOptions = {},
  ): Promise<PresentationPageRasterResult> {
    options.signal?.throwIfAborted();
    assertRequest(request);
    const pixelSize = resolveSlideRasterPixelSize(request.profile);
    if (!isSlideRasterPixelSizeWithinBudget(pixelSize)) {
      throw new SlidesPageRasterizationError(
        'slides.page-raster.pixel_budget_exceeded',
        'Presentation page output exceeds the pixel limit',
      );
    }

    const runId = this.createRunId();
    const pages: PresentationRasterizedPage[] = [];
    for (const slideNumber of request.slideNumbers) {
      options.signal?.throwIfAborted();
      const result = await this.rasterizePage(
        request.source,
        slideNumber,
        request.profile,
        `${runId}:slide:${slideNumber}`,
        options.signal,
      );
      options.signal?.throwIfAborted();
      const verified = await verifyRasterResult(result, pixelSize, slideNumber);
      pages.push({
        slideNumber,
        slideId: request.source.renderModel.slides[slideNumber - 1].slideId,
        ...verified,
      });
      options.onPageCompleted?.({
        completedPages: pages.length,
        totalPages: request.slideNumbers.length,
      });
    }

    return {
      pages,
      widthPx: pixelSize.widthPx,
      heightPx: pixelSize.heightPx,
    };
  }

  /** 与 render 同一套资源物化和 worker，只是直接交回像素；页码与像素预算同样复核。 */
  async renderPixels(
    request: PresentationPagePixelsRequest,
    options: Pick<PresentationPageRasterizationOptions, 'signal'> = {},
  ): Promise<PresentationPagePixels> {
    options.signal?.throwIfAborted();
    assertRequest({ ...request, slideNumbers: [request.slideNumber] });
    const pixelSize = resolveSlideRasterPixelSize(request.profile);
    if (!isSlideRasterPixelSizeWithinBudget(pixelSize)) {
      throw new SlidesPageRasterizationError(
        'slides.page-raster.pixel_budget_exceeded',
        'Presentation page output exceeds the pixel limit',
      );
    }
    const result = await this.rasterizePage(
      request.source,
      request.slideNumber,
      request.profile,
      `${this.createRunId()}:pixels:${request.slideNumber}`,
      options.signal,
    );
    if (result.status === 'failure') {
      throw mapRasterFailure(result.error.code, request.slideNumber);
    }
    // codec 已核对字节数与宽高一致；这里再核对宽高就是请求的那个，防止 worker 换了尺寸。
    if (result.format !== 'rgba' || result.widthPx !== pixelSize.widthPx || result.heightPx !== pixelSize.heightPx) {
      throw new SlidesPageRasterizationError(
        'slides.page-raster.render_failed',
        'Presentation page worker returned pixels of an unexpected size',
        request.slideNumber,
      );
    }
    return {
      slideNumber: request.slideNumber,
      widthPx: result.widthPx,
      heightPx: result.heightPx,
      rgba: result.bytes,
    };
  }

  private async rasterizePage(
    source: PresentationPageRasterSource,
    slideNumber: number,
    profile: SlideRasterProfile,
    requestId: string,
    signal: AbortSignal | undefined,
  ): Promise<SlideRasterResult> {
    const slide = source.renderModel.slides[slideNumber - 1];
    const materializedSlide = await materializePresentationPage({
      slide,
      sourcePackageBytes: source.sourcePackageBytes,
    });
    try {
      return await this.invokeRasterWorker(
        {
          requestId,
          slide: materializedSlide,
          slideSize: source.renderModel.slideSize,
          profile,
        },
        signal ? { signal } : undefined,
      );
    } catch (error) {
      // Host admission 在发往 worker 前执行；它不是 renderer 执行失败。
      if (error instanceof SlideRasterRequestError) {
        throw new SlidesPageRasterizationError(
          'slides.page-raster.invalid_request',
          `Presentation page raster request was rejected (${error.fieldPath})`,
          slideNumber,
        );
      }
      throw error;
    }
  }
}

function assertRequest(request: Pick<PresentationPageRasterRequest, 'source' | 'slideNumbers'>): void {
  const slideCount = request.source.renderModel.slides.length;
  const uniqueSlideNumbers = new Set(request.slideNumbers);
  if (
    request.slideNumbers.length === 0
    || uniqueSlideNumbers.size !== request.slideNumbers.length
    || request.slideNumbers.some(slideNumber => (
      !Number.isInteger(slideNumber)
      || slideNumber < 1
      || slideNumber > slideCount
    ))
  ) {
    throw new SlidesPageRasterizationError(
      'slides.page-raster.invalid_request',
      'Presentation page selection is invalid',
    );
  }
}

async function verifyRasterResult(
  result: SlideRasterResult,
  expected: { readonly widthPx: number; readonly heightPx: number },
  slideNumber: number,
): Promise<Omit<PresentationRasterizedPage, 'slideNumber' | 'slideId'>> {
  if (result.status === 'failure') {
    throw mapRasterFailure(result.error.code, slideNumber);
  }
  if (result.widthPx !== expected.widthPx || result.heightPx !== expected.heightPx) {
    throw invalidPng(slideNumber);
  }
  try {
    const inspected = await inspectImageBytes(result.bytes, {
      maxImagePixels: SLIDES_RASTER_MAX_OUTPUT_PIXELS,
    });
    if (
      inspected.mediaType !== 'image/png'
      || inspected.width !== expected.widthPx
      || inspected.height !== expected.heightPx
      || inspected.byteLength !== result.bytes.byteLength
    ) {
      throw invalidPng(slideNumber);
    }
    return {
      bytes: result.bytes,
      byteLength: inspected.byteLength,
      sha256: inspected.sha256,
      widthPx: inspected.width,
      heightPx: inspected.height,
    };
  } catch (error) {
    if (error instanceof SlidesPageRasterizationError) {
      throw error;
    }
    throw invalidPng(slideNumber);
  }
}

function mapRasterFailure(
  code: SlideRasterErrorCode,
  slideNumber: number,
): SlidesPageRasterizationError {
  switch (code) {
    case 'slides.raster.invalid_request':
      return new SlidesPageRasterizationError(
        'slides.page-raster.invalid_request',
        'Presentation page raster request was rejected',
        slideNumber,
      );
    case 'slides.raster.resource_load_failed':
      return new SlidesPageRasterizationError(
        'slides.page-raster.resource_load_failed',
        'Presentation page resources could not be loaded',
        slideNumber,
      );
    case 'slides.raster.render_failed':
    case 'slides.raster.encode_failed':
      return new SlidesPageRasterizationError(
        'slides.page-raster.render_failed',
        'Presentation page rendering failed',
        slideNumber,
      );
  }
}

function invalidPng(slideNumber: number): SlidesPageRasterizationError {
  return new SlidesPageRasterizationError(
    'slides.page-raster.invalid_png',
    'Presentation page worker returned an invalid PNG',
    slideNumber,
  );
}
