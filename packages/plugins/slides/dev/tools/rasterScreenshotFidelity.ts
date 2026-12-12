import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PresentationScreenshotRuntime } from '../../src/backend/features/presentationScreenshot/orchestration/PresentationScreenshotRuntime';
import type { SlideRasterRequest } from '../../src/shared/slideRasterization';

export async function assertScreenshotPublication(slide: SlideRasterRequest['slide']): Promise<void> {
  const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'slides-screenshot-smoke-'));
  try {
    const screenshotRuntime = new PresentationScreenshotRuntime({
      loadSource: async () => ({
        identity: {
          presentationId: 'smoke-deck',
          title: 'Smoke Deck',
          versionId: 'smoke-version-1',
          versionNumber: 1,
          sourceKind: 'generated',
        },
        renderModel: {
          presentationId: 'smoke-deck',
          title: 'Smoke Deck',
          version: 1,
          sourceKind: 'generated',
          slideSize: { width: 1, height: 1, unit: 'in' },
          slides: [slide],
          capabilities: {
            hasSemanticRender: true,
            hasReferencePreview: false,
            hasHitTest: true,
            hasSelection: true,
          },
        },
      }),
    });
    const screenshot = await screenshotRuntime.render({
      presentationId: 'smoke-deck',
      selection: { kind: 'all' },
      profile: {
        id: 'slides-screenshot-electron-smoke-v1',
        viewportWidthPx: 2,
        pixelRatio: 1,
      },
      encoding: { kind: 'agent_review_jpeg' },
      output: { kind: 'directory', root: outputRoot, overwrite: false },
    });
    if (screenshot.slides.length !== 1) {
      throw new Error('Slides screenshot orchestration returned an incomplete batch');
    }
    const outputBytes = await fs.readFile(path.join(outputRoot, 'slide-001.jpg'));
    const outputMetadata = await sharp(outputBytes).metadata();
    if (outputMetadata.format !== 'jpeg' || outputMetadata.hasAlpha === true) {
      throw new Error('Slides screenshot orchestration published an invalid JPEG');
    }
    console.log(
      `slides screenshot orchestration smoke passed: ${screenshot.slides.length} page(s)`,
    );
  } finally {
    await fs.rm(outputRoot, { recursive: true, force: true });
  }
}
