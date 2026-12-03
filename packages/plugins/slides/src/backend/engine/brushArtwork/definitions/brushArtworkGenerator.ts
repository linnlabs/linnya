import type {
  BrushArtworkIntent,
  BrushArtworkPixelSize,
  BrushArtworkRenderRequest,
} from '@plugin/slides/shared';

export const BRUSH_ARTWORK_UPSTREAM_COMMIT = '2b8d8c6b8bf7d2eb740875bf08853d66d31f9dbf';
export const BRUSH_ARTWORK_ADAPTER_VERSION = 'v2';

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
