import { describe, expect, it } from 'vitest';
import type { DeckSpec } from '@plugin/slides/shared';

import { PresentationBuildFailureError } from '../../presentationBuildFailure';
import { PRESENTATION_BUILD_MATERIALIZATION_IMAGE_MAX_BYTES } from '../definitions/presentationBuildWorkerProtocol';
import { preparePresentationMaterialization } from './preparePresentationMaterialization';

/** 每个 assetId 一张图；base64 长度按解码字节换算，不需要真实像素。 */
function deckReferencing(assetIds: readonly string[]): DeckSpec {
  return {
    title: 'Photo budget',
    slides: assetIds.map((assetId, index) => ({
      slideNumber: index + 1,
      spec: {
        type: 'freeform',
        elements: [{
          type: 'image',
          position: { x: 0, y: 0, w: 10, h: 5.625 },
          src: { kind: 'generated_asset', assetId },
        }],
      },
    })),
  };
}

function resolverWithDecodedBytes(decodedBytes: number) {
  const payloadByAssetId = new Map<string, string>();
  return {
    async resolveImageSource(source: { readonly kind: string; readonly assetId?: string }) {
      const assetId = source.assetId ?? '';
      let payload = payloadByAssetId.get(assetId);
      if (payload === undefined) {
        // 每个 assetId 用不同字符，保证是不同的图。
        payload = String.fromCharCode(65 + payloadByAssetId.size).repeat(Math.ceil(decodedBytes / 3) * 4);
        payloadByAssetId.set(assetId, payload);
      }
      return { kind: 'data_uri' as const, dataUri: `data:image/jpeg;base64,${payload}` };
    },
  };
}

describe('preparePresentationMaterialization', () => {
  it('resolves Host-owned images on a clone and leaves the author DeckSpec unchanged', async () => {
    const deckSpec = {
      title: 'Prepared deck',
      slides: [{
        slideNumber: 1,
        spec: {
          type: 'freeform' as const,
          elements: [{
            type: 'image' as const,
            position: { x: 1, y: 1, w: 2, h: 2 },
            src: { kind: 'generated_asset' as const, assetId: 'image-1' },
          }],
        },
      }],
    };

    const prepared = await preparePresentationMaterialization(
      deckSpec,
      undefined,
      {
        imageSourceResolver: {
          async resolveImageSource() {
            return { kind: 'data_uri', dataUri: 'data:image/png;base64,iVBORw0KGgo=' };
          },
        },
      },
    );

    expect(deckSpec.slides[0]?.spec.elements[0]?.src).toEqual({
      kind: 'generated_asset',
      assetId: 'image-1',
    });
    expect(prepared.deckSpec.slides[0]?.spec.elements[0]).toMatchObject({
      src: { kind: 'data_uri' },
    });
  });

  it('不同照片总量超出预算时报作者可修的素材错误，同一张照片重复引用只算一次', async () => {
    const photoBytes = Math.ceil(PRESENTATION_BUILD_MATERIALIZATION_IMAGE_MAX_BYTES * 0.6);

    const reused = await preparePresentationMaterialization(
      deckReferencing(['photo', 'photo', 'photo', 'photo']),
      undefined,
      { imageSourceResolver: resolverWithDecodedBytes(photoBytes) },
    );
    expect(reused.deckSpec.slides).toHaveLength(4);

    const failure = await preparePresentationMaterialization(
      deckReferencing(['photo-a', 'photo-b', 'photo-a']),
      undefined,
      { imageSourceResolver: resolverWithDecodedBytes(photoBytes) },
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PresentationBuildFailureError);
    if (!(failure instanceof PresentationBuildFailureError)) return;
    expect(failure.failure).toMatchObject({
      code: 'slides.asset.image_budget_exceeded',
      phase: 'asset',
      retryable: false,
      sourceFixable: true,
    });
    expect(failure.failure.summary).toContain('2 distinct images');
  });
});
