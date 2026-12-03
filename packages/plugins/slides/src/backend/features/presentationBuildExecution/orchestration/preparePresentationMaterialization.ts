import { materializeShapeBackdrops } from './materializeShapeBackdrops';
import { prepareShapeTextAutofit } from '../../../engine/text/prepareShapeTextAutofit';
import type { DeckSpec } from '@plugin/slides/shared';
import type {
  DeckAssembleOptions,
  ImageSourceResolverPort,
  SvgGraphicAssetResolverPort,
  SvgGraphicFallbackRasterizerPort,
} from '@plugin/slides/backend-engine-core';
import { prefetchPptxImages } from '../../../engine/assets/imagePrefetch';
import { resolveImageSources } from '../../../engine/assets/imageSourceResolver';
import { resolveSvgGraphicAssets } from '../../../engine/assets/svgGraphicAssetResolver';
import { rasterizeSvgGraphicPptxFallbacks } from '../../../engine/svgGraphic/pptx/svgGraphicPptxPlan';
import { SvgGraphicMaterializationError } from '../../../engine/svgGraphic/definitions/svgGraphicMaterializationError';

import {
  createPresentationBuildFailure,
  PresentationBuildFailureError,
} from '../../presentationBuildFailure';
import type { PresentationMaterializationInput } from '../definitions/presentationBuildExecution';
import { describeImageBudgetOverflow } from '../functions/materializationImageTable';

export interface PreparePresentationMaterializationPorts {
  readonly imageSourceResolver?: ImageSourceResolverPort;
  readonly svgGraphicAssetResolver?: SvgGraphicAssetResolverPort;
  readonly svgGraphicFallbackRasterizer?: SvgGraphicFallbackRasterizerPort;
}

/**
 * 把 Host I/O 与浏览器能力收敛为一次性的纯内存 DTO。
 * 作者 DeckSpec 始终先克隆，解析结果不会污染持久化源码事实。
 */
export async function preparePresentationMaterialization(
  deckSpec: DeckSpec,
  options: DeckAssembleOptions | undefined,
  ports: PreparePresentationMaterializationPorts,
): Promise<PresentationMaterializationInput> {
  const preparedDeckSpec = structuredClone(deckSpec);
  if (ports.imageSourceResolver) {
    await resolveImageSources(
      preparedDeckSpec,
      ports.imageSourceResolver,
      options?.assetContext,
    );
  }
  await prefetchPptxImages(preparedDeckSpec);
  // 图片全部变成 data URI 之后、渲染 SVG 兜底图之前检查：超预算是作者能改的素材问题，尽早报。
  assertImageBudget(preparedDeckSpec);

  const svgAssets = ports.svgGraphicAssetResolver
    ? await resolveSvgGraphicAssets(
      preparedDeckSpec,
      ports.svgGraphicAssetResolver,
      options?.assetContext,
    )
    : new Map();
  if (svgAssets.size > 0 && !ports.svgGraphicFallbackRasterizer) {
    throw new SvgGraphicMaterializationError(
      'slides.svg.render_failed',
      'SVG Graphic fallback rasterizer is unavailable.',
    );
  }
  const svgFallbacks = ports.svgGraphicFallbackRasterizer
    ? await rasterizeSvgGraphicPptxFallbacks(
      svgAssets,
      ports.svgGraphicFallbackRasterizer,
    )
    : [];

  if (await materializeShapeBackdrops(preparedDeckSpec, svgAssets)) assertImageBudget(preparedDeckSpec);

  return {
    deckSpec: preparedDeckSpec,
    shapeTextAutofit: await prepareShapeTextAutofit(preparedDeckSpec),
    svgAssets: [...svgAssets.values()],
    svgFallbacks,
  };
}

function assertImageBudget(deck: DeckSpec): void {
  const imageBudgetOverflow = describeImageBudgetOverflow(deck);
  if (imageBudgetOverflow !== null) {
    throw new PresentationBuildFailureError(createPresentationBuildFailure({
      code: 'slides.asset.image_budget_exceeded',
      summary: imageBudgetOverflow,
    }));
  }
}
