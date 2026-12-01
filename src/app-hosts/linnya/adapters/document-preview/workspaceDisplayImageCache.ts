import path from 'node:path';
import { DOCUMENT_PREVIEW_IMAGE_TIERS, type DocumentDisplayImageTier } from '@app/schemas';
import { createFileImageVariantCache } from 'src/domains/document-preview';
import { getWorkspaceDataPath } from 'src/shared/utils/pathManager';

export function displayImageCacheKey(identity: string, tier: Exclude<DocumentDisplayImageTier, 'original'>): string {
  return JSON.stringify(['display-v1', identity, tier]);
}

export function createWorkspaceDisplayImageCache() {
  const variants = createFileImageVariantCache(path.join(getWorkspaceDataPath(), 'document-preview-images'));
  return {
    variants,
    async removeManagedVariants(sha256: string) {
      // 多篇文档可共享同一组派生图，只有最后一个原图资产回收时才删除。
      const tiers = [...DOCUMENT_PREVIEW_IMAGE_TIERS, 4096] as const;
      await Promise.all(tiers.map(tier => variants.delete(displayImageCacheKey(`asset:${sha256}`, tier))));
    },
  };
}
