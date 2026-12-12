import type { ProjectImageEntry, ProjectImagePage, ProjectImageQuery } from '../projectReadRuntime.ts';

/** 输入按资产 ID 续读。多读一个实际命中项才能区分最后一页和刚好满页。 */
export function projectImagePage(query: ProjectImageQuery, candidates: Iterable<ProjectImageEntry>): ProjectImagePage {
  const limit = query.limit ?? 50;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('图片分页大小应在 1 到 100 之间');
  const search = query.search?.trim().normalize('NFC').toLowerCase();
  const items: ProjectImageEntry[] = [];
  for (const item of candidates) {
    if (search && !item.originalName?.normalize('NFC').toLowerCase().includes(search)) continue;
    if (items.length === limit) return { items, nextAfterAssetId: items[limit - 1].assetId };
    items.push(item);
  }
  return { items, nextAfterAssetId: null };
}
