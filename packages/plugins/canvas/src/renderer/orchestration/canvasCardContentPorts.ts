import type { CanvasSurfacePorts } from '../definitions/canvasSurface';
import type { CanvasCardContent } from '../features/cardMedia';

/** 卡片内容（引用的文档、文档预览、图片）接到画布表面的那一组端口。 */
export function canvasCardContentPorts(content: CanvasCardContent) {
  return {
    createContent: content.create,
    readContentIdentity: content.contentIdentity,
    readContentLoading: content.loading,
    readReferencesVisible: content.referencesVisible,
    readReferences: content.references,
    readDocumentTitles: content.documentTitles,
    refreshReferences: content.refreshReferences,
    refreshVisibleContent: content.refreshVisible,
    readThumbnailCards: content.thumbnailCards,
    retryContent: content.retry,
    subscribeContent: content.subscribe,
    resolveImageSource: content.resolveImageSource,
  } satisfies Partial<CanvasSurfacePorts>;
}
