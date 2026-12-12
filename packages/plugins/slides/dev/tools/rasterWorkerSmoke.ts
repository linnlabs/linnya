import path from 'node:path';
import { app } from 'electron';
import { registerHiddenWorker } from '../../../../../src/electron-main/hidden-worker/standaloneHiddenWorkerRuntime';
import { clearHiddenWorkersForTests } from '../../../../../src/electron-main/hidden-worker/hiddenWorkerRuntime';
import { SandboxProfileRegistry } from '../../../../../src/features/sandbox/SandboxProfileRegistry';
import { SandboxService } from '../../../../../src/features/sandbox/SandboxService';
import { createSandboxEvaluatorTestRunner } from '../../../../../src/features/sandbox/testing/createSandboxEvaluatorTestRunner';
import { createSlidesRasterWorkerDefinition } from '../../src/backend/features/slideRasterWorker/infrastructure/createSlidesRasterWorkerDefinition';
import { materializeIntrinsicTextBoxes } from '../../src/backend/engine/text/materializeIntrinsicTextBoxes';
import { RenderModelMapper } from '../../src/backend/engine/parser/RenderModelMapper';
import {
  applyTextLayoutToRenderModel,
  prewarmTextLayoutForRenderModel,
} from '../../src/backend/engine/text/renderModelTextLayout';
import { pptComposeProfile, readPptComposeRawPayload } from '../../src/backend/sandbox/pptComposeProfile';
import {
  buildDeckSpecFromDirectInput,
} from '../../src/backend/codegen/compose/presentationComposeInput';
import {
  compileFlexInput,
  initYoga,
  isFlexComposeInput,
} from '../../src/backend/codegen/compose/flex-layout';
import { resolveSlideSizeInches } from '../../src/shared';
import type { SlideRasterRequest } from '../../src/shared/slideRasterization';
import { assertGeneratedChartRenders, assertTransparentChartRenders, GENERATED_CHART_RASTER_SOURCE } from './rasterChartFidelity';
import { assertGradientFidelityRenders, assertPaintPngRenders } from './rasterGradientFidelity';
import { assertCenterRotationRenders } from './rasterRotationFidelity';
import { assertScreenshotPublication } from './rasterScreenshotFidelity';
import { assertDeckSourceShapeGeometryRenders } from './rasterShapeGeometryFidelity';
import { assertSvgGraphicFallbackRenders } from './rasterSvgGraphicFidelity';
import { assertSystemFontDecksRender } from './rasterSystemFontFidelity';
import { assertTextBackdropInspection } from './rasterTextBackdropFidelity';

const request: SlideRasterRequest = {
  requestId: 'slides-raster-electron-smoke',
  slide: {
    slideId: 'smoke-slide',
    index: 0,
    layoutKey: 'blank',
    background: {
      paint: {
        type: 'linear',
        angle: 30,
        stops: [
          { color: '#1E3A8A', position: 0 },
          { color: '#60A5FA', position: 1 },
        ],
      },
    },
    elements: [
      {
        id: 'radial-fill',
        kind: 'shape',
        geometry: { type: 'preset', name: 'rect' },
        box: { x: 0.1, y: 0.1, w: 0.35, h: 0.35, unit: 'in' },
        zIndex: 1,
        fill: {
          type: 'radial',
          stops: [
            { color: '#FFFFFF', position: 0 },
            { color: '#F97316', position: 1 },
          ],
        },
      },
      {
        id: 'linear-stroke',
        kind: 'shape',
        geometry: { type: 'preset', name: 'line' },
        box: { x: 0.1, y: 0.7, w: 0.8, h: 0.1, unit: 'in' },
        zIndex: 2,
        fill: { type: 'none' },
        stroke: {
          width: 2,
          paint: {
            type: 'linear',
            angle: 0,
            stops: [
              { color: '#22C55E', position: 0 },
              { color: '#FACC15', position: 1 },
            ],
          },
        },
      },
    ],
  },
  slideSize: { width: 1, height: 1, unit: 'in' },
  profile: {
    id: 'slides-raster-electron-smoke-v1',
    viewportWidthPx: 2,
    viewportHeightPx: 2,
    pixelRatio: 1,
    format: 'png',
  },
};

async function run(): Promise<void> {
  await app.whenReady();
  const requestedPackageRoot = process.argv[2];
  const packageRoot = requestedPackageRoot
    ? path.resolve(requestedPackageRoot)
    : path.resolve(__dirname, '../..');
  await registerHiddenWorker(createSlidesRasterWorkerDefinition({
    logger: { debug: console.debug, warn: console.warn },
    runtime: {
      mode: requestedPackageRoot ? 'artifact-runtime' : 'source-development',
      packageRoot,
      rootSource: requestedPackageRoot ? 'explicit' : 'workspace',
    },
  }));

  try {
    await assertPaintPngRenders(request);
    await assertGradientFidelityRenders(request);
    await assertSvgGraphicFallbackRenders();
    await assertCenterRotationRenders();
    await assertTransparentChartRenders();
    await assertGeneratedChartRenders(await compileDeckSourceToRenderModel(
      GENERATED_CHART_RASTER_SOURCE,
      'generated-chart-raster-contract',
    ));

    await assertDeckSourceShapeGeometryRenders(compileDeckSourceToRenderModel);
    await assertTextBackdropInspection(compileDeckSourceToRenderModel);
    await assertSystemFontDecksRender(compileDeckSourceToRenderModel);
    await assertScreenshotPublication(request.slide);
  } finally {
    await clearHiddenWorkersForTests();
  }
}

async function compileDeckSourceToRenderModel(source: string, presentationId: string) {
  const registry = new SandboxProfileRegistry();
  registry.register(pptComposeProfile);
  const sandbox = new SandboxService(registry, createSandboxEvaluatorTestRunner());
  const execution = await sandbox.execute({
    profileId: 'ppt_compose',
    language: 'javascript',
    source,
    profileMode: 'codegen-source',
    capabilities: [{ name: 'host.compose', maxBytes: 256 * 1024 }],
  });
  if (!execution.success) {
    throw new Error(`deck.js sandbox failed: ${execution.error?.message ?? 'unknown error'}`);
  }
  const composePayload = readPptComposeRawPayload(execution.value);
  if (!composePayload || !isFlexComposeInput(composePayload.rawPayload)) {
    throw new Error('deck.js did not produce a Flex compose payload');
  }
  await initYoga();
  const compiled = compileFlexInput(composePayload.rawPayload);
  if (!compiled.input || compiled.error) {
    throw new Error(`Flex compose failed: ${compiled.error ?? 'missing input'}`);
  }
  const deckSpec = buildDeckSpecFromDirectInput(compiled.input);
  await materializeIntrinsicTextBoxes(deckSpec);
  const slideSize = resolveSlideSizeInches(deckSpec.layout);
  const renderModel = new RenderModelMapper().fromGeneratedDeck(
    presentationId,
    1,
    deckSpec.title,
    deckSpec,
    slideSize,
  );
  await prewarmTextLayoutForRenderModel(renderModel);
  return applyTextLayoutToRenderModel(renderModel);
}

void run().then(
  () => {
    app.exit(0);
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    app.exit(1);
  },
);
