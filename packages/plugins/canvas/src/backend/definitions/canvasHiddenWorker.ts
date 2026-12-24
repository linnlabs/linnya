import type { HiddenWorkerDefinition } from '@plugin/backend/hiddenWorkerRuntime';
import {
  CANVAS_RENDER_CHANNELS,
  CANVAS_RENDER_WORKER_ID,
  CANVAS_RENDER_VIEWPORT_LIMITS,
} from '../../shared/rendering/definitions/canvasRenderProtocol';

/** Host 在首次出图前要登记窗口和资源路径，消息编解码仍由出图功能在实际请求时提供。 */
export function canvasHiddenWorkerSettings(
  paths: Pick<HiddenWorkerDefinition, 'workerHtmlPath' | 'preloadPath'>
) {
  return {
    id: CANVAS_RENDER_WORKER_ID,
    requestChannel: CANVAS_RENDER_CHANNELS.request,
    responseChannel: CANVAS_RENDER_CHANNELS.response,
    readyChannel: CANVAS_RENDER_CHANNELS.ready,
    cancelChannel: CANVAS_RENDER_CHANNELS.cancel,
    workerHtmlPath: paths.workerHtmlPath,
    preloadPath: paths.preloadPath,
    renderingMode: 'offscreen',
    htmlCanvas: true,
    partition: 'hidden-worker:canvas-render',
    renderViewport: { channel: CANVAS_RENDER_CHANNELS.viewport, ...CANVAS_RENDER_VIEWPORT_LIMITS },
    readyTimeoutMs: 15000,
    requestTimeoutMs: 30000,
    idleTimeoutMs: 5 * 60 * 1000,
  } satisfies Partial<HiddenWorkerDefinition>;
}
