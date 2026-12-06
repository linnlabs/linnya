import type { ReadingPosition } from '../definitions/readingPosition';

// 按文档记，不按编辑器记：文档外壳以文档 ID 为 key 挂载，每次切换标签都会新建编辑器。
// 一篇只存一个小对象，窗口关闭时随之消失，不持久化。
const positions = new Map<string, ReadingPosition>();

export function saveReadingPosition(documentId: string, position: ReadingPosition): void {
  positions.set(documentId, position);
}

export function readReadingPosition(documentId: string): ReadingPosition | null {
  return positions.get(documentId) ?? null;
}
