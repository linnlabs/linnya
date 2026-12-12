import type Database from 'better-sqlite3';
import type { ProjectImageThumbnailRef } from '@linnya/plugin-host-contract/backend/projectReadRuntime';
import { listAvailableProjectAssetIds } from 'src/domains/assets/features/document-asset-facts';
import { ASSET_IMAGE_MAX_PIXELS } from 'src/domains/assets/definitions/imageAssetPolicy';
import { readManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import { createManagedImageStoragePaths } from 'src/domains/assets/shared/managed-image-storage';
import { assertProjectExists } from 'src/domains/projects';
import { activeWorkspaceDocumentProjects } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createWorkspaceVerifiedImageLoader, WorkspaceVerifiedImageError } from 'src/features/workspace/assets/shared/verified-image';
import { decodeImageThumbnailPixels, encodeRgbaPng } from 'src/shared/media/image-pixels';

export async function readProjectImageThumbnail(db: Database.Database, appDataRoot: string, ref: ProjectImageThumbnailRef) {
  assertProjectExists(db, ref.projectId);
  // 目录打开后归属可能已释放。只凭列表里的旧引用不能继续读取像素。
  if (!listAvailableProjectAssetIds(db, ref.projectId, [ref.assetId], activeWorkspaceDocumentProjects).length) return null;
  const { storeId } = readManagedImageStoreBinding(db);
  const { contentRoot } = createManagedImageStoragePaths(appDataRoot, storeId);
  const loader = createWorkspaceVerifiedImageLoader({ db, storage: { appDataRoot, contentRoot }, maxImagePixels: ASSET_IMAGE_MAX_PIXELS });
  try {
    const [image] = await loader.loadImages([{ assetId: ref.assetId }]);
    const pixels = await decodeImageThumbnailPixels({ bytes: image.bytes, maxEdge: 256, maxInputPixels: ASSET_IMAGE_MAX_PIXELS });
    return 'data:image/png;base64,' + Buffer.from(await encodeRgbaPng(pixels)).toString('base64');
  } catch (error) {
    if (error instanceof WorkspaceVerifiedImageError) return null;
    throw error;
  }
}
