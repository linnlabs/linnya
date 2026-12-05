import type { DocumentImageAsset, DocumentReferenceCandidate } from '@app/schemas';
import type { CanvasPoint, CanvasRectangle } from '@plugin/canvas/shared';
export interface CanvasCardCreationPort {
  prepareImage(documentId: string, bytesBase64: string): Promise<DocumentImageAsset>;
  queryDocuments(keyword: string): Promise<readonly DocumentReferenceCandidate[]>;
}
export type CanvasPreparedImage = Pick<
  DocumentImageAsset,
  'assetId' | 'displayWidth' | 'displayHeight'
>;
/**
 * 从文件树拖进画布时的提示：文档给出松手后卡片的世界外框，文件夹给出指针在舞台里的位置。
 * 拖动途中浏览器只给数据类型、不给内容，所以分辨文件夹靠宿主文件树多放的一个类型标记。
 */
export type CanvasTreeDropHint =
  | { readonly kind: 'document'; readonly rect: CanvasRectangle }
  | { readonly kind: 'folder'; readonly point: CanvasPoint };
