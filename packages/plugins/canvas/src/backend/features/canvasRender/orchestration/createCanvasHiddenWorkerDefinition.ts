import type { HiddenWorkerDefinition } from '@plugin/backend/hiddenWorkerRuntime';
import {
  CANVAS_RENDER_PROTOCOL,
  CanvasWorkerRequestSchema,
  CanvasWorkerResponseSchema,
  CanvasWorkerReadySchema,
} from '../../../../shared/rendering';
import { canvasHiddenWorkerSettings } from '../../../definitions/canvasHiddenWorker';

export function createCanvasHiddenWorkerDefinition(paths: {
  readonly workerHtmlPath: string;
  readonly preloadPath: string;
}): HiddenWorkerDefinition {
  return {
    ...canvasHiddenWorkerSettings(paths),
    createRequestPayload(value) {
      const request = CanvasWorkerRequestSchema.parse(value);
      return { requestId: request.requestId, payload: request };
    },
    parseResponsePayload(value) {
      const response = CanvasWorkerResponseSchema.parse(value);
      return { requestId: response.result.requestId, response: response.result };
    },
    parseReadyPayload: value => {
      CanvasWorkerReadySchema.parse(value);
    },
    createCancelPayload: (requestId: string) => ({ protocol: CANVAS_RENDER_PROTOCOL, requestId }),
  };
}
