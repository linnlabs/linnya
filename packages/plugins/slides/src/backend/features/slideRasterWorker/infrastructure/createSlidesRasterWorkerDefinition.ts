import type { PluginLoggerPort } from '@plugin/backend/workspaceRuntime';
import type { HiddenWorkerDefinition } from '@plugin/backend/hiddenWorkerRuntime';
import { resolveSlidesWorkerLocation } from '../../../infrastructure/resolveSlidesWorkerLocation';
import { slidesRasterWorkerSettings } from '../definitions/slidesRasterWorkerSettings';
import {
  SLIDES_RASTER_WORKER_PROTOCOL_VERSION,
  createSlideRasterWorkerCancelPayload,
  createSlideRasterWorkerRequestPayload,
  extractSlideRasterRequestId,
  parseSlideRasterRequest,
  parseSlideRasterWorkerReadyPayload,
  parseSlideRasterWorkerResponsePayload,
} from '@plugin/slides/shared/slideRasterization';
import type { SlidesRasterWorkerRuntimeLocation } from '../definitions/slidesRasterWorkerPaths';
import { resolveSlidesRasterWorkerPaths } from '../functions/resolveSlidesRasterWorkerPaths';

export interface CreateSlidesRasterWorkerDefinitionOptions {
  runtime?: SlidesRasterWorkerRuntimeLocation;
  logger: Pick<PluginLoggerPort, 'debug' | 'warn'>;
}

export function createSlidesRasterWorkerDefinition(
  options: CreateSlidesRasterWorkerDefinitionOptions,
): HiddenWorkerDefinition {
  const runtime = options.runtime ?? resolveSlidesWorkerLocation();
  const paths = resolveSlidesRasterWorkerPaths({ runtime });
  options.logger.debug('slides.raster.registered', {
    mode: runtime.mode, rootSource: runtime.rootSource, protocol: SLIDES_RASTER_WORKER_PROTOCOL_VERSION,
    html: 'dist/raster-worker/worker.html', preload: 'dist/backend/raster-worker-preload.cjs',
  });

  return {
    ...slidesRasterWorkerSettings,
    ...paths,
    createRequestPayload: (input) => {
      try {
        const request = parseSlideRasterRequest(input);
        return {
          requestId: request.requestId,
          payload: createSlideRasterWorkerRequestPayload(request),
        };
      } catch (error) {
        options.logger.warn('slides.raster.request_rejected', { reason: readErrorMessage(error) });
        throw error;
      }
    },
    parseResponsePayload: (payload) => {
      try {
        const response = parseSlideRasterWorkerResponsePayload(payload);
        return {
          requestId: response.requestId,
          response: response.result,
        };
      } catch (error) {
        options.logger.warn('slides.raster.response_rejected');
        throw error;
      }
    },
    parseReadyPayload: (payload) => {
      try {
        parseSlideRasterWorkerReadyPayload(payload);
      } catch (error) {
        options.logger.warn('slides.raster.ready_rejected');
        throw error;
      }
    },
    createCancelPayload: createSlideRasterWorkerCancelPayload,
    extractRequestIdFromInvalidPayload: extractSlideRasterRequestId,
  };
}

function readErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown';
}
