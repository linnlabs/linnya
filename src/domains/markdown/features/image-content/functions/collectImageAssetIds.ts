import { isRecord } from '@linnya/foundation';

/** 正文、块历史和 Pending 的属性快照使用同一个 assetId 字段。这里只读已持久化的图片事实。 */
export function collectImageAssetIds(value: unknown): string[] {
  // 一篇长文可能有十几万个 JSON 值。共用结果序列，避免为每个属性分配空数组并逐层展开。
  const ids: string[] = [];
  function visit(item: unknown): void {
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
    } else if (isRecord(item)) {
      if (item.blockType === 'image' && Object.prototype.propertyIsEnumerable.call(item, 'assetId') && typeof item.assetId === 'string' && item.assetId) {
        ids.push(item.assetId);
      }
      for (const key in item) {
        if (Object.prototype.hasOwnProperty.call(item, key)) visit(item[key]);
      }
    }
  }
  visit(value);
  return ids;
}
