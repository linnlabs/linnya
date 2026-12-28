import { resolveSlideSizeInches } from '@plugin/slides/shared/deckSpec';
import { resolveImageCropRegion } from '@plugin/slides/shared/render-geometry';
import { RenderModelMapper } from '../../engine/parser/RenderModelMapper';
import { resolveImageSourceRef } from '../../engine/assets/imageAssetResolver';
import { readAssetDimensions } from '../../engine/assets/imageNaturalSize';
import { resolveAssetRef } from '../../engine/parser/render-model/RenderModelShared';
import { createBuildImageResolver } from '../../engine/assets/imageSourceResolver';
import { prepareFlowTextMeasurements } from '../../engine/text/renderModelTextLayout';
import type { ImageSourceResolverPort, ImageSourceResolveContext } from '../../engine/types';
import type { FlowMeasurement, FlowMeasurements } from '../definitions/flowMeasurements';
import { buildDeckSpecFromDirectInput, type DirectComposeInput, type DirectElementInput } from './presentationComposeInput';

function needsFlowText(element: DirectElementInput): boolean {
  const evidence = element._layoutConstraintEvidence;
  return element.type === 'text' && evidence?.positionMode === 'flow'
    && evidence.declared.heightInches === undefined && element.style?.writingMode !== 'vertical-rl';
}

/** 首轮只确定作者身份与布局约束。字体和图片只能在宿主准备，绝不从 sandbox 接受度量。 */
export async function prepareFlowMeasurements(input: DirectComposeInput, sourceResolver: ImageSourceResolverPort | undefined,
  context: ImageSourceResolveContext): Promise<FlowMeasurements | undefined> {
  const facts: Record<string, FlowMeasurement> = {};
  if (input.slides.some(slide => slide.elements.some(needsFlowText))) {
    // 首轮还没有 SVG 接管结果。只投影所需正文，不触发图表、图片或 SVG 的渲染流程。
    const deck = buildDeckSpecFromDirectInput({ ...input, slides: input.slides.map(slide => ({
      elements: slide.elements.filter(needsFlowText),
    })) });
    const model = new RenderModelMapper().fromGeneratedDeck('flow-measurement', 1, deck.title, deck, resolveSlideSizeInches(deck.layout));
    Object.assign(facts, await prepareFlowTextMeasurements(model));
  }
  const resolver = sourceResolver && createBuildImageResolver(sourceResolver);
  for (const slide of input.slides) {
    for (const element of slide.elements) {
      const evidence = element._layoutConstraintEvidence;
      if (element.type !== 'image' || !element.src || evidence?.positionMode !== 'flow') continue;
      const { w, h } = element.position;
      if (!((w > 0 && h === 0 && evidence.declared.heightInches === undefined)
        || (h > 0 && w === 0 && evidence.declared.widthInches === undefined))) continue;
      const ref = resolveImageSourceRef(element.src);
      if (ref.kind === 'brush_artwork' || (!resolver && ref.kind !== 'data_uri')) continue;
      const source = resolver ? await resolver.resolveImageSource(ref, context) : ref;
      const image = await readAssetDimensions(resolveAssetRef(source));
      if (!image) continue;
      const crop = resolveImageCropRegion(element.crop);
      facts[evidence.layoutNodeId] = { aspectRatio: image.width * crop.width / (image.height * crop.height) };
    }
  }
  return Object.keys(facts).length ? facts : undefined;
}
