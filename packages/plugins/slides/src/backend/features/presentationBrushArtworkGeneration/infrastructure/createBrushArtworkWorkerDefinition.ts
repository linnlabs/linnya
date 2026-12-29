import { resolveSlidesWorkerLocation } from '../../../infrastructure/resolveSlidesWorkerLocation';
import { brushArtworkWorkerSettings } from '../definitions/brushArtworkWorkerSettings';
import type { HiddenWorkerDefinition } from '@plugin/backend/hiddenWorkerRuntime';
import {
  createBrushArtworkWorkerCancelPayload,
  createBrushArtworkWorkerRequestPayload,
  extractBrushArtworkRequestId,
  parseBrushArtworkRenderRequest,
  parseBrushArtworkWorkerReadyPayload,
  parseBrushArtworkWorkerResponsePayload,
} from '@plugin/slides/shared/brushArtwork';
import type { BrushArtworkWorkerRuntimeLocation } from '../definitions/brushArtworkWorkerPaths';
import { resolveBrushArtworkWorkerPaths } from '../functions/resolveBrushArtworkWorkerPaths';

export function createBrushArtworkWorkerDefinition(
  runtime: BrushArtworkWorkerRuntimeLocation = resolveSlidesWorkerLocation(),
): HiddenWorkerDefinition {
  const paths = resolveBrushArtworkWorkerPaths(runtime);
  return {
    ...brushArtworkWorkerSettings,
    ...paths,
    createRequestPayload(input) {
      const request = parseBrushArtworkRenderRequest(input);
      return {
        requestId: request.requestId,
        payload: createBrushArtworkWorkerRequestPayload(request),
      };
    },
    parseResponsePayload(payload) {
      const response = parseBrushArtworkWorkerResponsePayload(payload);
      return { requestId: response.requestId, response: response.result };
    },
    parseReadyPayload: parseBrushArtworkWorkerReadyPayload,
    createCancelPayload: createBrushArtworkWorkerCancelPayload,
    extractRequestIdFromInvalidPayload: extractBrushArtworkRequestId,
  };
}
