/// <reference lib="webworker" />

import * as brush from 'p5.brush/standalone';
import {
  createBrushArtworkRenderFailure,
  formatBrushArtworkFailureReason,
  parseBrushArtworkRenderRequest,
  type BrushArtworkRenderResult,
} from '@plugin/slides/shared/brushArtwork';
import { renderBrushArtworkIntent } from '../functions/renderBrushArtworkIntent';

const workerScope: DedicatedWorkerGlobalScope = self;

workerScope.onmessage = (event: MessageEvent<unknown>): void => {
  void render(event.data);
};

async function render(value: unknown): Promise<void> {
  let requestId = 'invalid-brush-request';
  try {
    const request = parseBrushArtworkRenderRequest(value);
    requestId = request.requestId;
    const canvas = new OffscreenCanvas(request.widthPx, request.heightPx);
    if (!canvas.getContext('webgl2')) {
      post(createBrushArtworkRenderFailure(
        request.requestId,
        'slides.brush.runtime_unavailable',
        'WebGL2 is unavailable for Brush artwork generation.',
      ));
      return;
    }
    brush.load(canvas);
    warmRuntime(request.widthPx, request.heightPx, request.intent.backgroundColor);
    renderBrushArtworkIntent(request);
    let blob: Blob;
    try {
      blob = await canvas.convertToBlob({ type: 'image/png' });
    } catch (error) {
      post(createBrushArtworkRenderFailure(
        request.requestId,
        'slides.brush.encode_failed',
        `Brush artwork PNG encoding failed: ${formatBrushArtworkFailureReason(error)}`,
      ));
      return;
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    post({
      status: 'success',
      requestId: request.requestId,
      widthPx: request.widthPx,
      heightPx: request.heightPx,
      bytes,
    }, bytes.buffer);
  } catch (error) {
    // 原因要带出去：上游 p5.brush 或 WebGL 的报错是定位哪一幅、为什么失败的唯一线索。
    post(createBrushArtworkRenderFailure(
      requestId,
      'slides.brush.render_failed',
      `Brush artwork rendering failed: ${formatBrushArtworkFailureReason(error)}`,
    ));
  }
}

/**
 * 上游会延迟初始化笔尖与 compositor；同一 job worker 先在真实画布上预热一遍，再画真实结果
 * （每次绘制先 clear，预热的笔迹不会留下）。
 * 不能另开一张小画布预热：上游第一次用到流场时按当时的画布尺寸建网格、之后不再重建，真实画布上的点
 * 几乎都落在网格外，带 field 的笔触和 mass 填充（内部会开 hand 流场）整段画不出来；另一张画布的
 * framebuffer 还会被带到真实画布的 WebGL context 上（bindFramebuffer 报 object does not belong to this context）。
 */
function warmRuntime(widthPx: number, heightPx: number, backgroundColor: string): void {
  renderBrushArtworkIntent({
    requestId: 'brush-warmup',
    widthPx,
    heightPx,
    intent: {
      seed: 0,
      backgroundColor,
      quality: 'draft',
      layers: [
        {
          stroke: { brush: 'HB', color: '#334155', weight: 1 },
          marks: [{ type: 'line', from: [8, 14], to: [92, 14] }],
        },
        {
          fill: { kind: 'watercolor', color: '#9A3412', opacity: 80 },
          marks: [{ type: 'ellipse', center: [24, 52], radiusX: 12, radiusY: 18 }],
        },
        {
          fill: { kind: 'mass', brush: 'pastel', color: '#475569', strength: 0.4 },
          hatch: { brush: 'rotring', color: '#334155', spacing: 4 },
          marks: [{ type: 'rect', x: 42, y: 34, width: 22, height: 34 }],
        },
        {
          fill: { kind: 'wash', color: '#C4B5FD', opacity: 80 },
          marks: [{ type: 'polygon', points: [[72, 34], [92, 48], [76, 70]] }],
        },
      ],
    },
  });
}

function post(result: BrushArtworkRenderResult, transfer?: ArrayBuffer): void {
  workerScope.postMessage(result, transfer ? [transfer] : []);
}
