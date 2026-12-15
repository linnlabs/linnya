import type { SlidesInsertedObject } from '@plugin/slides/shared/authoringEditing';
import type { SlideClipboardContent } from '../definitions/elementClipboard';

/** 粘贴与创建副本都相对来源错开这一步（英寸）。 */
export const PASTE_OFFSET = 0.2;
// 编译器坐标格点是 1e-4 英寸，比较位置时容忍浮点误差。
const SAME_POSITION_EPSILON = 1e-6;

export function offsetForPaste(objects: readonly SlidesInsertedObject[]): SlidesInsertedObject[] {
  return objects.map(object => ({ ...object, editKey: `inserted-${crypto.randomUUID()}`,
    box: { ...object.box, x: object.box.x + PASTE_OFFSET, y: object.box.y + PASTE_OFFSET } }));
}

/**
 * 创建副本不覆盖剪贴板内容，但会占用剪贴板下一次粘贴的落点（例如先复制再创建副本，两者都从同一来源错开一步）。
 * 此时只把剪贴板的位置推进到副本，内容保持用户复制时的值，下一次粘贴再错开一步，不与副本完全重合。
 */
export function advanceClipboardPastPlacedObjects(
  content: SlideClipboardContent,
  documentId: string,
  placed: readonly SlidesInsertedObject[],
): SlideClipboardContent | null {
  if (content.documentId !== documentId || content.objects.length !== placed.length) return null;
  const advanced: SlidesInsertedObject[] = [];
  for (const [index, object] of content.objects.entries()) {
    const target = placed[index];
    if (!target || !isNextPastePosition(object.box, target.box)) return null;
    advanced.push({ ...object, box: target.box });
  }
  return { documentId, objects: advanced };
}

function isNextPastePosition(source: SlidesInsertedObject['box'], placed: SlidesInsertedObject['box']): boolean {
  return Math.abs(source.x + PASTE_OFFSET - placed.x) < SAME_POSITION_EPSILON
    && Math.abs(source.y + PASTE_OFFSET - placed.y) < SAME_POSITION_EPSILON
    && Math.abs(source.w - placed.w) < SAME_POSITION_EPSILON
    && Math.abs(source.h - placed.h) < SAME_POSITION_EPSILON;
}
