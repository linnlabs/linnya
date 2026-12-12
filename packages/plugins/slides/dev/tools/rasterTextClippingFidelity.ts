import sharp from 'sharp';
import { invokeHiddenWorker } from '../../../../../src/electron-main/hidden-worker/standaloneHiddenWorkerRuntime';
import type { PresentationRenderModel } from '../../src/shared/renderModel';
import { parseSlideRasterResult } from '../../src/shared/slideRasterization';
import { readPixel } from './rasterPixels';
import {
  TEXT_CLIPPING_AUDIT_CASES,
  createTextClippingAuditDeckSource,
} from '../fixtures/textClippingAuditFixture';

export async function assertTextClippingAuditRenders(
  fontFamily: string,
  compile: (source: string, id: string) => Promise<PresentationRenderModel>,
): Promise<void> {
  const renderModel = await compile(
    createTextClippingAuditDeckSource(fontFamily),
    'text-clipping-audit-e2e',
  );

  for (const [index, testCase] of TEXT_CLIPPING_AUDIT_CASES.entries()) {
    const slide = renderModel.slides[index];
    const fullTextNode = slide?.elements[0];
    const prefixTextNode = slide?.elements[1];
    if (fullTextNode?.kind !== 'text' || prefixTextNode?.kind !== 'text') {
      throw new Error(`${testCase.id}: text clipping fixture lost its two text nodes`);
    }
    const firstInline = fullTextNode.paragraphs[0]?.runs[0];
    const fullRun = firstInline && 'text' in firstInline ? firstInline : undefined;
    if (
      fullRun?.text !== testCase.text
      || fullRun.text.includes('\u00A0')
      || fullRun.fontFamily !== fontFamily
      || fullRun.letterSpacing !== testCase.letterSpacingPt
    ) {
      throw new Error(`${testCase.id}: text clipping fixture semantics drifted before rasterization`);
    }

    const raster = parseSlideRasterResult(await invokeHiddenWorker('slides-raster', {
      requestId: `slides-text-clipping-${testCase.id}-e2e`,
      slide,
      slideSize: renderModel.slideSize,
      profile: {
        id: `slides-text-clipping-${testCase.id}-e2e-v1`,
        viewportWidthPx: 1600,
        viewportHeightPx: 900,
        pixelRatio: 1,
        format: 'png',
      },
    }));
    if (raster.status === 'failure') {
      throw new Error(`${testCase.id}: text clipping raster failed: ${raster.error.code}: ${raster.error.message}`);
    }
    await assertFinalGlyphExtendsPastPrefix(
      raster.bytes,
      raster.widthPx,
      raster.heightPx,
      testCase,
    );
    console.log(`${testCase.id} final glyph passed without NBSP: ${fontFamily}`);
  }
}

async function assertFinalGlyphExtendsPastPrefix(
  bytes: Uint8Array,
  width: number,
  height: number,
  testCase: (typeof TEXT_CLIPPING_AUDIT_CASES)[number],
): Promise<void> {
  const decoded = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (decoded.info.width !== width || decoded.info.height !== height) {
    throw new Error(`${testCase.id}: decoded dimensions do not match worker result`);
  }
  const scale = width / 10;
  const fullBounds = findDarkPixelBounds(
    decoded.data,
    decoded.info.channels,
    width,
    height,
    toPixelSearchBox(testCase.box, scale),
  );
  const prefixBounds = findDarkPixelBounds(
    decoded.data,
    decoded.info.channels,
    width,
    height,
    toPixelSearchBox({ ...testCase.box, y: testCase.box.y + 0.5 }, scale),
  );
  if (fullBounds == null || prefixBounds == null) {
    throw new Error(`${testCase.id}: full text or prefix text was not visibly rasterized`);
  }
  if (fullBounds.right - prefixBounds.right < 2) {
    throw new Error(
      `${testCase.id}: final glyph did not extend past prefix; fullRight=${fullBounds.right}, prefixRight=${prefixBounds.right}`,
    );
  }
}

interface PixelSearchBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface DarkPixelBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function toPixelSearchBox(
  box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  scale: number,
): PixelSearchBox {
  return {
    left: Math.floor(box.x * scale),
    top: Math.floor(box.y * scale),
    right: Math.ceil((box.x + box.w) * scale),
    bottom: Math.ceil((box.y + box.h) * scale),
  };
}

function findDarkPixelBounds(
  bytes: Buffer,
  channels: number,
  width: number,
  height: number,
  search: PixelSearchBox,
): DarkPixelBounds | null {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = Math.max(search.top, 0); y < Math.min(search.bottom, height); y += 1) {
    for (let x = Math.max(search.left, 0); x < Math.min(search.right, width); x += 1) {
      const [red, green, blue] = readPixel(bytes, channels, width, x, y);
      if (red >= 220 && green >= 220 && blue >= 220) {
        continue;
      }
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return right < 0 ? null : { left, top, right, bottom };
}
