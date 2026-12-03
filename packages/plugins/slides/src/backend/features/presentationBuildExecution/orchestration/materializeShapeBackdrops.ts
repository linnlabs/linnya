import { randomUUID } from 'node:crypto';
import { resolveSlideSizeInches, type DeckSpec, type SvgGraphicResolvedAsset } from '@plugin/slides/shared';
import { createAspectRatioSlideRasterProfile } from '@plugin/slides/shared/slideRasterization';
import { attachImageNaturalSizes } from '../../../engine/assets/imageNaturalSize';
import { RenderModelMapper } from '../../../engine/parser/RenderModelMapper';
import { applyTextLayoutToRenderModel, prewarmTextLayoutForRenderModel } from '../../../engine/text/renderModelTextLayout';

/** 只改导出副本：效果图片插在原卡片正下方。后续编辑仍从原始作者对象和实际下层重算。 */
export async function materializeShapeBackdrops(deck: DeckSpec, svgAssets: ReadonlyMap<string, SvgGraphicResolvedAsset>): Promise<boolean> {
  let added = false;
  for (const entry of deck.slides) {
    const shape = entry.spec.elements.find(element => element.type === 'shape' && element.style?.backdrop);
    if (shape?.type !== 'shape' || !shape.style?.backdrop) continue;
    const index = entry.spec.elements.findIndex(element => element === shape);
    // 映射只覆盖卡片与下层，前景中的照片、文字和图表不应增加这次渲染开销。
    const spec = entry.spec.type === 'structured'
      ? { ...entry.spec, elements: entry.spec.elements.slice(0, index + 1) }
      : { ...entry.spec, elements: entry.spec.elements.slice(0, index + 1) };
    const slideSize = resolveSlideSizeInches(deck.layout);
    const model = new RenderModelMapper().fromGeneratedDeck('backdrop', 1, deck.title,
      { ...deck, slides: [{ ...entry, spec }] }, slideSize, {}, svgAssets);
    await attachImageNaturalSizes(model);
    const textOptions = { prepareEditingMeasurements: false };
    await prewarmTextLayoutForRenderModel(model, undefined, textOptions);
    applyTextLayoutToRenderModel(model, undefined, undefined, textOptions);
    const slide = model.slides[0];
    const card = slide.elements.find(node => node.zIndex === index && node.kind === 'shape' && node.backdrop);
    if (!card) throw new Error('Slide backdrop shape is missing from the render model');
    // 常规页面用 144 dpi，同时约束长边在 2400 px 内，避免超大物理页面整页分配。
    const scale = Math.min(144, 2400 / Math.max(slideSize.width, slideSize.height));
    const { invokeSlidesRasterWorker } = await import('../../slideRasterWorker/orchestration/invokeSlidesRasterWorker');
    const raster = await invokeSlidesRasterWorker({
      requestId: `backdrop-${randomUUID()}`, slide, slideSize: model.slideSize, backdropOnlyId: card.id,
      profile: createAspectRatioSlideRasterProfile({ id: 'shape-backdrop', slideSize: model.slideSize,
        viewportWidthPx: Math.round(slideSize.width * scale), pixelRatio: 1 }),
    });
    if (raster.status === 'failure') throw new Error(`${raster.error.code}: ${raster.error.message}`);
    const src = { kind: 'data_uri' as const, dataUri: `data:image/png;base64,${Buffer.from(raster.bytes).toString('base64')}` };
    // PNG 尺寸必须取整。同位覆盖原卡，不能用默认 contain 把图片外框再缩小或居中偏移。
    entry.spec.elements.splice(index, 0, { type: 'image', position: { ...shape.position }, src, fitMode: 'cover' });
    delete shape.style.backdrop;
    added = true;
  }
  return added;
}
