export {
  createInertCanvasText,
  hydrateCanvasManagedImages,
} from './functions/hydrateCanvasManagedImages';
export { hydrateCanvasDocumentTags } from './functions/hydrateCanvasDocumentTags';
export { installCanvasCardInk } from './functions/installCanvasCardInk';
export {
  resolveCanvasDisplayImages,
  readCachedCanvasDisplayImage,
  clearCanvasDisplayImageCache,
} from './orchestration/resolveCanvasDisplayImages';

export { createCanvasImageSurface } from './functions/createCanvasImageSurface';
export {
  createCanvasDocumentSurface,
  canvasDocumentPreviewMessage,
} from './functions/createCanvasDocumentSurface';
export { projectCanvasDocumentSurface } from './functions/projectCanvasDocumentSurface';
export type { CanvasDocumentSurfacePresentation } from './definitions/canvasDocumentSurface';
