import { shallowReactive } from 'vue';
import { errorToString } from '@linnya/foundation';
import { listProjectImagePage, readImageThumbnail } from '../rowWindowTransport';

export function projectImageCatalog(
  translate: (key: string) => string,
  report: (message: string) => void
) {
  const previews = shallowReactive(new Map<string, string | null>());
  let session = 0;
  function closeImageCatalog() {
    session++;
    previews.clear();
  }
  return {
    closeImageCatalog,
    thumbnail: (id: string) => previews.get(id),
    async listProjectImageAssets(request: { containerId: string; query: string }) {
      closeImageCatalog();
      const current = session;
      const choices = shallowReactive<{ assetId: string; label: string }[]>([]);
      // 已发布的编辑器接收一个候选数组。先交付第一页，再逐页追加；换搜索词或关闭时丢弃旧页。
      async function load(afterAssetId?: string) {
        const page = await listProjectImagePage({ ...request, afterAssetId });
        if (session !== current) return;
        for (const item of page.items) {
          previews.set(item.assetId, null);
          choices.push({
            assetId: item.assetId,
            label: item.originalName ?? translate('base.image.untitled'),
          });
        }
        async function thumbnailsAndNext() {
          // 缩略图要单独解码；限制同时解码的数量，避免大目录阻塞第一屏或新的搜索。
          for (let i = 0; i < page.items.length && session === current; i += 4) {
            await Promise.all(
              page.items.slice(i, i + 4).map(async ({ assetId }) => {
                try {
                  const url = await readImageThumbnail(request.containerId, assetId);
                  if (session === current) previews.set(assetId, url);
                } catch (error) {
                  // 单张图片读取失败时仍可按原名选择其他项目资产。
                  if (session === current) report(errorToString(error));
                }
              })
            );
          }
          if (session === current && page.nextAfterAssetId) await load(page.nextAfterAssetId);
        }
        void thumbnailsAndNext().catch(error => {
          if (session === current) report(errorToString(error));
        });
      }
      try {
        await load();
      } catch (error) {
        if (session === current) report(errorToString(error));
      }
      return choices;
    },
  };
}
