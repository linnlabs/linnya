import {
  SLIDES_RASTER_WORKER_ID,
  SLIDES_RASTER_WORKER_READY_CHANNEL,
  SLIDES_RASTER_WORKER_REQUEST_CHANNEL,
  SLIDES_RASTER_WORKER_RESPONSE_CHANNEL,
  SLIDES_RASTER_WORKER_CANCEL_CHANNEL,
} from '@plugin/slides/shared/slideRasterization/definitions/slideRasterWorkerProtocol';

export const slidesRasterWorkerSettings = {
  id: SLIDES_RASTER_WORKER_ID,
  requestChannel: SLIDES_RASTER_WORKER_REQUEST_CHANNEL,
  responseChannel: SLIDES_RASTER_WORKER_RESPONSE_CHANNEL,
  readyChannel: SLIDES_RASTER_WORKER_READY_CHANNEL,
  cancelChannel: SLIDES_RASTER_WORKER_CANCEL_CHANNEL,
  partition: 'hidden-worker:slides-raster',
  readyTimeoutMs: 10_000,
  requestTimeoutMs: 20_000,
  idleTimeoutMs: 5 * 60 * 1000,
} as const;
