import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot';
import type { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { keepPlacedSelectionOnInitialFocus } from '../../../core/initialFocusPolicy';
import { readPlaceholderLayout, scrollEditorToBlock } from '../../RenderVirtualization';
import { fromReadingBlockPoint, toReadingBlockPoint } from '../functions/readingBlockPoint';
import { readReadingPosition, saveReadingPosition } from '../store/readingPositions';

function readScrollContainer(editor: Editor): HTMLElement | null {
  const container = resolveEditorScrollRoot(editor);
  return container?.isConnected && container.clientHeight > 0 ? container : null;
}

/**
 * 离开文档前记下阅读位置：视口顶端落在哪个根块的哪一处，以及选区。
 * 切换文档时先保存并关闭旧会话、再换外壳，所以这里旧编辑器还在屏幕上。
 * 外壳被收起（高度为 0）时量不出视口位置，就不记，沿用上一次记下的位置。
 */
export function rememberReadingPosition(editor: Editor, documentId: string, versionNumber?: number): void {
  if (editor.isDestroyed) return;
  const container = readScrollContainer(editor);
  if (!container) return;
  const viewportTop = container.getBoundingClientRect().top;
  for (const child of editor.view.dom.children) {
    if (!(child instanceof HTMLElement) || !child.dataset.id) continue;
    const rect = child.getBoundingClientRect();
    if (rect.bottom <= viewportTop) continue;
    const { doc, selection } = editor.state;
    const anchor = toReadingBlockPoint(doc, selection.anchor);
    const head = toReadingBlockPoint(doc, selection.head);
    const placeholder = readPlaceholderLayout(editor, editor.view.dom);
    saveReadingPosition(documentId, {
      topBlockId: child.dataset.id,
      placeholder: placeholder && versionNumber !== undefined ? { ...placeholder, versionNumber } : undefined,
      topOffsetPx: viewportTop - rect.top,
      selection: anchor && head ? { type: selection instanceof NodeSelection ? 'node' : 'text', anchor, head } : null,
    });
    return;
  }
}

/**
 * 回到文档时恢复阅读位置。大文档的目标块可能还是占位，先经 RenderVirtualization 的握手装好再滚动，
 * 所以要等它完成：打开流程等这里结束才返回，之后的跳转（例如点小节引用）不会被晚到的恢复盖掉。
 */
export async function restoreReadingPosition(editor: Editor, documentId: string): Promise<void> {
  const position = readReadingPosition(documentId);
  const container = readScrollContainer(editor);
  if (!position || !container || editor.isDestroyed) return;
  const scrolled = await scrollEditorToBlock(editor, position.topBlockId, {
    select: 'none',
    scrollContainer: container,
    // 滚到“块顶端再往下 topOffsetPx”：与离开时视口顶端的位置一致。
    scrollMarginTop: -position.topOffsetPx,
  });
  if (!scrolled.ok || editor.isDestroyed) return;
  // 焦点交给首开聚焦统一处理（用户正在别处输入时不抢）；这里只让它别把位置拉回开头。
  keepPlacedSelectionOnInitialFocus(editor);
  const { selection } = position;
  if (!selection) return;
  const doc = editor.state.doc;
  const anchor = fromReadingBlockPoint(doc, selection.anchor);
  const head = fromReadingBlockPoint(doc, selection.head);
  if (anchor === null || head === null) return;
  const node = selection.type === 'node' ? doc.nodeAt(anchor) : null;
  const restored = node && NodeSelection.isSelectable(node)
    ? NodeSelection.create(doc, anchor)
    : TextSelection.between(doc.resolve(anchor), doc.resolve(head));
  editor.view.dispatch(editor.state.tr.setSelection(restored));
}
