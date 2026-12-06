import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { ReadingBlockPoint } from '../definitions/readingPosition';

/** 文档位置 → 所在根块与块内位置差；根块之间的位置记在后一块的起点。 */
export function toReadingBlockPoint(doc: ProseMirrorNode, pos: number): ReadingBlockPoint | null {
  const $pos = doc.resolve(pos);
  const index = $pos.index(0);
  if (index >= doc.childCount) return null;
  const root = doc.child(index);
  const blockId: unknown = root.attrs.id;
  if (typeof blockId !== 'string' || !blockId) return null;
  return { blockId, offset: pos - $pos.posAtIndex(index, 0) };
}

/** 根块与块内位置差 → 当前文档里的位置；块已不在时返回 null。 */
export function fromReadingBlockPoint(doc: ProseMirrorNode, point: ReadingBlockPoint): number | null {
  let start = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    const root = doc.child(index);
    if (root.attrs.id === point.blockId) return start + Math.min(point.offset, root.nodeSize);
    start += root.nodeSize;
  }
  return null;
}
