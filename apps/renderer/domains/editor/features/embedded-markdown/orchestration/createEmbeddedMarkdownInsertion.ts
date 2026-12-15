import type { Editor } from '@tiptap/core';
import { clamp } from '@linnya/foundation';
import type { JsonValue } from '@app/schemas';
import { assertMarkdownDocument } from '@linnya/markdown-document-core/validation';
import type {
  EmbeddedMarkdownClientPoint,
  EmbeddedMarkdownInsertion,
} from '@linnya/plugin-host-contract/renderer/embeddedMarkdownEditor';

function resolveClientDropPosition(
  editor: Editor,
  point: EmbeddedMarkdownClientPoint,
): number | null {
  const maxPos = editor.state.doc.content.size;
  const dom = editor.view.dom;
  const canHitTest = dom.isConnected && typeof dom.ownerDocument.elementFromPoint === 'function';
  if (canHitTest) {
    const direct = editor.view.posAtCoords({ left: point.clientX, top: point.clientY });
    if (direct) return clamp(direct.pos, 0, maxPos);
  }

  // 卡片纸面内边距或正文下方空白区域不在 `.ProseMirror` 盒子内，按相对位置落到文首/文末或同行内沿。
  const rect = dom.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  if (point.clientY >= rect.bottom) return editor.isEmpty ? clamp(1, 0, maxPos) : maxPos;
  if (point.clientY <= rect.top) return 0;
  if (!canHitTest) return null;

  const clampedLeft = clamp(point.clientX, rect.left + 1, Math.max(rect.left + 1, rect.right - 1));
  const horizontal = editor.view.posAtCoords({ left: clampedLeft, top: point.clientY });
  return horizontal ? clamp(horizontal.pos, 0, maxPos) : null;
}

/**
 * 异步图片准备期间锚点随正文事务映射；外层切卡会主动取消全部锚点。
 * 传入视口坐标（如外部拖放落点）时按 ProseMirror `posAtCoords` 定位纯插入点，不覆盖当前选区；
 * 坐标解析失败或未传坐标（如粘贴）时沿用当前选区书签。
 */
export function createEmbeddedMarkdownInsertion(
  editor: Editor,
  release: () => void,
  point?: EmbeddedMarkdownClientPoint,
): EmbeddedMarkdownInsertion {
  let droppedPos = point ? resolveClientDropPosition(editor, point) : null;
  let bookmark = droppedPos === null ? editor.state.selection.getBookmark() : null;
  let active = true;
  const map = ({ transaction }: { transaction: import('@tiptap/pm/state').Transaction }) => {
    if (droppedPos !== null) {
      droppedPos = clamp(transaction.mapping.map(droppedPos), 0, editor.state.doc.content.size);
    } else if (bookmark) {
      bookmark = bookmark.map(transaction.mapping);
    }
  };
  const cancel = () => { if (!active) return; active = false; editor.off('transaction', map); release(); };
  editor.on('transaction', map);
  return {
    insert(content: JsonValue) {
      if (!active) return false;
      assertMarkdownDocument(content, editor.schema);
      let target: { from: number; to: number };
      if (droppedPos !== null) {
        target = { from: droppedPos, to: droppedPos };
      } else if (bookmark) {
        const selection = bookmark.resolve(editor.state.doc);
        target = { from: selection.from, to: selection.to };
      } else {
        return false;
      }
      const node = editor.schema.nodeFromJSON(content);
      cancel();
      return editor.commands.insertContentAt(target, node.type === editor.schema.topNodeType ? node.content.toJSON() : node.toJSON(), { updateSelection: false, errorOnInvalidContent: true });
    },
    cancel,
  };
}
