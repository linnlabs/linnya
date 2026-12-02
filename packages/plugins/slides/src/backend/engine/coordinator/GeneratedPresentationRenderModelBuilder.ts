import { resolveSlideSizeInches } from '@plugin/slides/shared/deckSpec';
import type { ManagedRenderImage, PresentationRenderModel } from '@plugin/slides/shared/renderModel';
import { attachImageNaturalSizes } from '../assets/imageNaturalSize';
import { resolveImageSources } from '../assets/imageSourceResolver';
import { resolveSvgGraphicAssets } from '../assets/svgGraphicAssetResolver';
import { RenderModelMapper } from '../parser/RenderModelMapper';
import {
  applyTextLayoutToRenderModel,
  prewarmTextLayoutForRenderModel,
} from '../text/renderModelTextLayout';
import type {
  DeckAssembleOptions,
  ImageSourceResolverPort,
  SlidesEngineRenderModelOptions,
  SlidesEngineGeneratedRenderModelSnapshot,
  SvgGraphicAssetResolverPort,
} from '../types';

/**
 * 只从已编译的 generated DeckSpec 构造渲染模型。
 *
 * 该能力刻意不依赖 PPTX reader、assembler 或 mutation compiler，使只读宿主
 * 能复用生产渲染语义，而无需装配完整作者工具链。
 */
export class GeneratedPresentationRenderModelBuilder {
  private readonly renderModelMapper = new RenderModelMapper();

  constructor(
    private readonly imageSourceResolver?: ImageSourceResolverPort,
    private readonly svgGraphicAssetResolver?: SvgGraphicAssetResolverPort,
  ) {}

  async build(
    nodeId: string,
    version: SlidesEngineGeneratedRenderModelSnapshot,
    assembleOptions?: DeckAssembleOptions,
    options: SlidesEngineRenderModelOptions = {}
  ): Promise<PresentationRenderModel> {
    if (version.sourceKind !== 'generated') {
      throw new Error('Generated render-model builder requires a generated presentation version');
    }
    // render-model 物化不得改写 repository 返回的版本快照。
    const materializedDeckSpec = structuredClone(version.deckSpec);
    const displayAssets = new Map<string, ManagedRenderImage>();
    const imageResolver = this.imageSourceResolver;
    if (imageResolver) {
      await resolveImageSources(
        materializedDeckSpec,
        options.displayImages && imageResolver.describeImageSource ? {
          async resolveImageSource(source, context) {
            if (context?.documentId && context.projectId) {
              const asset = await imageResolver.describeImageSource?.(source, context);
              if (asset) {
                displayAssets.set(asset.assetId, {
                  type: 'managed', documentId: context.documentId, projectId: context.projectId,
                  assetId: asset.assetId, mediaType: asset.mediaType, sha256: asset.sha256, width: asset.width, height: asset.height,
                });
                return { kind: 'document_asset', assetId: asset.assetId };
              }
            }
            return imageResolver.resolveImageSource(source, context);
          },
        } : imageResolver,
        assembleOptions?.assetContext
      );
    }
    const svgAssets = this.svgGraphicAssetResolver
      ? await resolveSvgGraphicAssets(
        materializedDeckSpec,
        this.svgGraphicAssetResolver,
        assembleOptions?.assetContext,
      )
      : new Map();
    const renderModel = this.renderModelMapper.fromGeneratedDeck(
      nodeId,
      version.versionNumber,
      version.title,
      materializedDeckSpec,
      resolveSlideSizeInches(materializedDeckSpec.layout),
      { canEditSourceSelection: options.canEditSourceSelection === true, displayAssets },
      svgAssets,
    );
    await attachImageNaturalSizes(renderModel);
    await prewarmTextLayoutForRenderModel(renderModel, undefined, options);
    return applyTextLayoutToRenderModel(renderModel, undefined, undefined, options);
  }
}
