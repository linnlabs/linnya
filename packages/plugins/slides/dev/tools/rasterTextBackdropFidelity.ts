import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { SpatialAnalyzer } from '../../src/backend/engine/quality/SpatialAnalyzer';
import { PresentationInspectionRuntime } from '../../src/backend/features/presentationInspection';
import { PresentationPageRasterizationRuntime } from '../../src/backend/features/presentationPageRasterization';
import { buildToolFeedbackPayload } from '../../src/backend/tools/inspectFeedback/feedbackPayload';
import type { PresentationRenderModel } from '../../src/shared/renderModel';

/**
 * 照片上的字走真实 inspect：本地图片物化 → worker 出 rgba 底图 → 字形带取样 → finding 准入。
 * 照片左半浅、右半深。白字在浅色区和透出白底的柔边上才该报，深色实心区要通过。
 */
export async function assertTextBackdropInspection(
  compile: (source: string, id: string) => Promise<PresentationRenderModel>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'slides-text-backdrop-smoke-'));
  try {
    const photoPath = path.join(root, 'split-photo.png');
    await sharp({ create: { width: 1000, height: 300, channels: 3, background: '#EEEEEE' } })
      .composite([{
        input: { create: { width: 500, height: 300, channels: 3, background: '#1E1E1E' } },
        left: 500,
        top: 0,
      }])
      .png()
      .toFile(photoPath);
    const renderModel = await compile(`
const slide = createSlide({ background: { color: '#FFFFFF' } });
slide.add(
  createImage({ src: ${JSON.stringify(photoPath)}, x: 0, y: 0, w: 10, h: 3, fitMode: 'cover', alt: 'split photo' }),
  createImage({ src: ${JSON.stringify(photoPath)}, x: 1, y: 3.25, w: 8, h: 2, fitMode: 'cover', softEdge: 36, maskShape: 'roundRect' }),
  createText({ content: 'Faded edge', x: 6, y: 3.27, w: 2, fontSize: 16, color: '#FFFFFF' }),
  createText({ content: 'Solid core', x: 6, y: 4.13, w: 2, fontSize: 16, color: '#FFFFFF' }),
  createText({ content: 'Pale sky caption', x: 1, y: 1, w: 3, fontSize: 18, color: '#FFFFFF' }),
  createText({ content: 'Night sky caption', x: 6, y: 1, w: 3, fontSize: 18, color: '#FFFFFF' }),
);
compose({ title: 'Text backdrop inspection', layout: '16x9', slides: [slide] });
`, 'text-backdrop-inspection');

    const rasterization = new PresentationPageRasterizationRuntime();
    const renderRequests: number[] = [];
    const analyzer = new SpatialAnalyzer();
    const runtime = new PresentationInspectionRuntime({
      loadSnapshot: async () => ({ versionId: 'smoke-version-1', renderModel }),
      loadSourceLocations: async () => undefined,
      buildFeedback: (presentationId, versionId, selected, editableTargets, options) => buildToolFeedbackPayload(
        presentationId, versionId, selected, editableTargets, {
          textBackdrops: options.textBackdrops,
          spatialAnalyzer: { analyzeSpatial: async ({ slideNodes }) => analyzer.analyze([...slideNodes]) },
        },
      ),
      textBackdrops: {
        renderPagePixels: async (request) => {
          renderRequests.push(request.slideNumber);
          return rasterization.renderPixels(request);
        },
        reportSkipped: (event) => {
          throw new Error(`Text backdrop was skipped in a real worker: ${JSON.stringify(event)}`);
        },
      },
    });
    const startedAt = performance.now();
    const result = await runtime.inspect({
      presentationId: 'text-backdrop-inspection',
      selection: { kind: 'all' },
      includeHeuristics: false,
    });
    const elapsedMs = Math.round(performance.now() - startedAt);

    if (renderRequests.length !== 1) {
      throw new Error(`Expected one shared backdrop render, got ${renderRequests.length}`);
    }
    const contrast = result.feedback.findings.filter((finding) => finding.code === 'text_contrast_low');
    const finding = contrast.find(item => item.evidence.kind === 'color_contrast' && item.evidence.textNode.label === 'Pale sky caption');
    const edge = contrast.find(item => item.evidence.kind === 'color_contrast' && item.evidence.textNode.label === 'Faded edge');
    if (contrast.length !== 2 || finding?.evidence.kind !== 'color_contrast' || edge?.evidence.kind !== 'color_contrast'
      || edge.evidence.containerInference !== 'rendered_backdrop' || edge.evidence.containerNode?.kind !== 'image') {
      throw new Error(`Expected only the pale and feathered captions to be reported, got ${JSON.stringify(contrast.map(item => item.evidence))}`);
    }
    const evidence = finding.evidence;
    // cover 适配与缩放会在两半交界处插值，取样格离交界远，读到的应当就是照片浅色本身。
    if (
      evidence.textNode.label !== 'Pale sky caption'
      || evidence.containerInference !== 'rendered_backdrop'
      || evidence.containerNode?.kind !== 'image'
      || evidence.backgroundColor !== '#EEEEEE'
    ) {
      throw new Error(`Unexpected text backdrop evidence: ${JSON.stringify(evidence)}`);
    }
    console.log(`Text backdrop inspection passed: rendered ${evidence.backgroundColor} under the pale caption, ${edge.evidence.backgroundColor} at the soft edge, ratio ${evidence.contrastRatio.toFixed(2)}, inspect ${elapsedMs}ms`);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
