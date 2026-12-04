import type { CanvasBitmapCache } from './CanvasBitmapCache';
import type { CanvasCardPresentation } from './CanvasCardPresentation';
import type { CanvasIdentityAtlas } from './CanvasIdentityAtlas';
import type { CanvasLines } from './CanvasLines';
import type { CanvasSceneMotion } from './CanvasSceneMotion';
import type { CanvasSpatialProjection } from '../../geometry/CanvasSpatialProjection';

export const CANVAS_TEXTURE_BUDGET_BYTES = 256 * 1024 * 1024;

export function readCanvasKernelStats(input: {
  readonly viewportCards: number;
  readonly renderableCards: number;
  readonly rasterCards: number;
  readonly cards: number;
  readonly edges: number;
  readonly renders: number;
  readonly bitmaps: CanvasBitmapCache;
  readonly identities: CanvasIdentityAtlas;
  readonly scene: CanvasSceneMotion;
  readonly lines: CanvasLines;
  readonly spatial: CanvasSpatialProjection;
}) {
  const bitmaps = input.bitmaps.readStats(),
    identities = input.identities.readStats();
  return {
    viewportCards: input.viewportCards,
    renderableCards: input.renderableCards,
    rasterCards: input.rasterCards,
    cards: input.cards,
    edges: input.edges,
    renders: input.renders,
    ...bitmaps,
    ...identities,
    estimatedTextureBytes: bitmaps.bitmapBytes + identities.identityBytes,
    textureBudgetBytes: CANVAS_TEXTURE_BUDGET_BYTES,
    ...input.scene.readStats(),
    ...input.lines.readStats(),
    ...input.spatial.readStats(),
  };
}

export function clearCanvasKernelState(input: {
  readonly presentation: CanvasCardPresentation;
  readonly destroyables: readonly { destroy(): void }[];
  readonly collections: readonly { clear(): void }[];
}): void {
  for (const part of input.destroyables) part.destroy();
  for (const collection of input.collections) collection.clear();
  input.presentation.clearTitles();
}
