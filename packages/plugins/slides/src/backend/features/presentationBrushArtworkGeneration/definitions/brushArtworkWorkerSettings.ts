import {
  SLIDES_BRUSH_WORKER_CANCEL_CHANNEL,
  SLIDES_BRUSH_WORKER_ID,
  SLIDES_BRUSH_WORKER_READY_CHANNEL,
  SLIDES_BRUSH_WORKER_REQUEST_CHANNEL,
  SLIDES_BRUSH_WORKER_RESPONSE_CHANNEL,
} from '@plugin/slides/shared/brushArtwork/definitions/brushArtworkWorkerProtocol';

export const brushArtworkWorkerSettings = {
  id: SLIDES_BRUSH_WORKER_ID,
  requestChannel: SLIDES_BRUSH_WORKER_REQUEST_CHANNEL,
  responseChannel: SLIDES_BRUSH_WORKER_RESPONSE_CHANNEL,
  readyChannel: SLIDES_BRUSH_WORKER_READY_CHANNEL,
  cancelChannel: SLIDES_BRUSH_WORKER_CANCEL_CHANNEL,
  partition: 'hidden-worker:slides-brush',
  readyTimeoutMs: 20_000,
  requestTimeoutMs: 30_000,
  idleTimeoutMs: 5 * 60 * 1000,
} as const;
