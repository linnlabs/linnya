import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { invokeHiddenWorker } from '../../../../../src/electron-main/hidden-worker/standaloneHiddenWorkerRuntime';
import type { PresentationRenderModel } from '../../src/shared/renderModel';
import { parseSlideRasterResult } from '../../src/shared/slideRasterization';
import { readPixel } from './rasterPixels';
import { createSystemFontResolutionRuntime } from '@plugin/backend/fontResolution';
import { assertIntrinsicTextFidelity } from './intrinsicTextFidelity';
import { assertTextEmphasisFidelity } from './textEmphasisFidelity';
import { assertTextClippingAuditRenders } from './rasterTextClippingFidelity';

export async function assertSystemFontDecksRender(
  compile: (source: string, id: string) => Promise<PresentationRenderModel>,
): Promise<void> {
  const runtimeRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'slides-font-smoke-'));
  const fontRuntime = createSystemFontResolutionRuntime({ runtimeDataDirectory: runtimeRoot });
  try {
    await fontRuntime.initialize();
    const [latin, eastAsian] = await Promise.all([
      fontRuntime.listFontFamilies({ script: 'latin', offset: 0, limit: 30 }),
      fontRuntime.listFontFamilies({ script: 'eastAsian', offset: 0, limit: 30 }),
    ]);
    const cases = [
      {
        script: 'latin',
        family: requireFontFamily(
          latin.families.find((candidate) => (
            candidate.styles.includes('regular') && candidate.styles.includes('bold')
          ))?.family,
          'latin regular+bold',
        ),
        text: 'Runtime-selected typography keeps English slides readable.',
      },
      {
        script: 'eastAsian',
        family: requireFontFamily(
          eastAsian.families.find((candidate) => (
            candidate.styles.includes('regular') && candidate.styles.includes('bold')
          ))?.family,
          'eastAsian regular+bold',
        ),
        text: '运行时选择字体后，中文换行与页面布局仍应清晰稳定。',
      },
    ] as const;

    for (const fontCase of cases) {
      const renderModel = await compile(
        createFontSmokeDeckSource(fontCase.family, fontCase.text),
        `system-font-${fontCase.script}-e2e`,
      );
      const firstText = renderModel.slides[0]?.elements.find((element) => element.kind === 'text');
      const firstInline = firstText?.kind === 'text' ? firstText.paragraphs[0]?.runs[0] : undefined;
      const firstRun = firstInline && 'text' in firstInline ? firstInline : undefined;
      if (firstRun?.fontFamily !== fontCase.family) {
        throw new Error(`${fontCase.script} theme font was not preserved in RenderModel`);
      }

      const raster = parseSlideRasterResult(await invokeHiddenWorker('slides-raster', {
        requestId: `slides-system-font-${fontCase.script}-e2e`,
        slide: renderModel.slides[0],
        slideSize: renderModel.slideSize,
        profile: {
          id: `slides-system-font-${fontCase.script}-e2e-v1`,
          viewportWidthPx: 960,
          viewportHeightPx: 540,
          pixelRatio: 1,
          format: 'png',
        },
      }));
      if (raster.status === 'failure') {
        throw new Error(`${fontCase.script} font raster failed: ${raster.error.code}: ${raster.error.message}`);
      }
      await assertTextPixels(raster.bytes, raster.widthPx, raster.heightPx, fontCase.script);
      console.log(`system ${fontCase.script} font passed: ${fontCase.family}, ${raster.widthPx}x${raster.heightPx}`);
    }
    const clippingFontFamily = latin.families.find((candidate) => (
      candidate.family === 'Avenir Next' && candidate.styles.includes('bold')
    ))?.family ?? cases[0].family;
    await assertTextClippingAuditRenders(clippingFontFamily, compile);
    await assertIntrinsicTextFidelity(clippingFontFamily, compile);
    const pingFang = await fontRuntime.checkFontFamily('PingFang SC');
    await assertTextEmphasisFidelity([
      ...cases.map(fontCase => fontCase.family), ...(pingFang.installed ? ['PingFang SC'] : []),
    ], compile);
  } finally {
    fontRuntime.dispose();
    await fs.rm(runtimeRoot, { recursive: true, force: true });
  }
}

function requireFontFamily(family: string | undefined, script: string): string {
  if (family === undefined) {
    throw new Error(`System font catalog returned no ${script} candidates`);
  }
  return family;
}

function createFontSmokeDeckSource(fontFamily: string, text: string): string {
  return `
const slide = createSlide({ background: { color: '#FFFFFF' } });
const title = createText(${JSON.stringify(text)});
title.position = 'absolute';
title.x = 0.8; title.y = 1.5; title.width = 8.4; title.height = 1.6;
title.fontSize = 28; title.fontWeight = 'bold'; title.color = '#111827';
slide.add(title);
compose({
  title: 'System Font E2E',
  layout: '16x9',
  theme: { fonts: { major: ${JSON.stringify(fontFamily)}, minor: ${JSON.stringify(fontFamily)} } },
  slides: [slide],
});
`;
}

async function assertTextPixels(
  bytes: Uint8Array,
  width: number,
  height: number,
  script: string,
): Promise<void> {
  const decoded = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (decoded.info.width !== width || decoded.info.height !== height) {
    throw new Error(`${script} font raster decoded dimensions do not match worker result`);
  }
  const startX = Math.floor(width * 0.08);
  const endX = Math.ceil(width * 0.92);
  const startY = Math.floor(height * 0.25);
  const endY = Math.ceil(height * 0.65);
  let darkPixelCount = 0;
  for (let y = startY; y < endY; y += 1) {
    for (let x = startX; x < endX; x += 1) {
      const [red, green, blue] = readPixel(decoded.data, decoded.info.channels, width, x, y);
      if (red < 220 || green < 220 || blue < 220) darkPixelCount += 1;
    }
  }
  if (darkPixelCount < 100) {
    throw new Error(`${script} system-font text was not visibly rasterized`);
  }
}
