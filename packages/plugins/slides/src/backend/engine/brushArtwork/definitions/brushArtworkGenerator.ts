import type {
  BrushArtworkIntent,
  BrushArtworkPixelSize,
  BrushArtworkRenderRequest,
} from '@plugin/slides/shared';

/**
 * Brush 画绑定身份的固定命名空间：已经画好的画是这份文稿的定稿，升级 p5.brush 或适配层都不重画旧画。
 * 取值是 Brush 首次上线时的适配版本与上游提交，已有绑定全部按这组值算出。改了它，所有已画好的画都对不上
 * 绑定：编辑和打开会用当前引擎整稿重画、外观改变，独立 CLI 与历史版本预览只读不重画，直接构建失败。
 * 所以升级引擎时不要改这里；当前引擎版本记在 renderer brushArtworkGeneration README。
 */
export const BRUSH_ARTWORK_IDENTITY_NAMESPACE = {
  adapterVersion: 'v2',
  upstreamCommit: 'fc37da3da3fa07e58edf880fb2788c5529a51ebe',
} as const;

export interface BrushArtworkGeneratedAsset extends BrushArtworkPixelSize {
  readonly bytes: Uint8Array;
}

/** Engine 只依赖“把自包含请求变成 PNG”这一能力，不知道 WebGL 或 Electron。 */
export interface BrushArtworkGeneratorPort {
  generateBrushArtwork(request: BrushArtworkRenderRequest): Promise<BrushArtworkGeneratedAsset>;
}

export interface BrushArtworkMaterializationIdentityInput extends BrushArtworkPixelSize {
  readonly intent: BrushArtworkIntent;
}
