import { DocumentPreviewImageRequestSchema, DocumentPreviewRequestSchema, MarkdownImageFilesRequestSchema } from '@app/schemas';
import { createManagedImageStoragePaths } from 'src/domains/assets/shared/managed-image-storage';
import { readManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import { getAppDataPath } from 'src/shared/utils/pathManager';
import { resolveMarkdownImageFiles } from '../../../application/markdown-image-assets';
import { listDocumentPreviewTypes } from '../../document-preview/listDocumentPreviewTypes';
import { createWorkspaceDocumentPreviewReader } from '../../document-preview/createWorkspaceDocumentPreviewReader';
import type { BackendRuntimeOwner } from '../../../backend-runtime/orchestration/backendRuntimeOwner';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

export function registerDocumentPreviewRequests(owner: BackendRuntimeOwner, registry: BackendRendererRequestRegistryPort): void {
  const database = owner.getServices().databaseService;
  if (!database) throw new Error('Document preview requires database service');
  const preview = createWorkspaceDocumentPreviewReader(database.getDb());
  registry.handle('document-preview:types', () => listDocumentPreviewTypes());
  registry.handle('document-preview:read', value => preview.read(DocumentPreviewRequestSchema.parse(value)));
  registry.handle('document-preview:read-image', value => preview.readImage(DocumentPreviewImageRequestSchema.parse(value)));
  // 与预览同属“读文档里的图片”：复制给外部应用时取本机文件路径。
  registry.handle('markdown-images:resolve-files', value => {
    const db = database.getDb();
    const appDataRoot = getAppDataPath();
    const { contentRoot } = createManagedImageStoragePaths(appDataRoot, readManagedImageStoreBinding(db).storeId);
    return resolveMarkdownImageFiles(MarkdownImageFilesRequestSchema.parse(value), { db, appDataRoot, contentRoot });
  });
}
