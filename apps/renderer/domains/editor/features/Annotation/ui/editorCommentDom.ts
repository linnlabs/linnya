import type { Editor } from '@tiptap/core'
import { getBlockPosIndex } from '../../../extensions/position/blockPosIndex'
import { getMountedRootBlockElement } from '../../RenderVirtualization'

/** 一段正文的外壳。离屏的段落没有内容，但占位也有准确的位置。只在当前编辑器里找，同屏可能有另一份文档。 */
export function findRootBlockElement(editor: Editor, blockId: string): HTMLElement | null {
  const mounted = getMountedRootBlockElement(blockId, editor)
  if (mounted) return mounted
  const position = getBlockPosIndex(editor.state.doc).get(blockId)
  const element = position === undefined ? null : editor.view.nodeDOM(position)
  return element instanceof HTMLElement ? element : null
}

/** 卡片列挂载的浮层，与正文在同一个滚动容器里，所以卡片随正文滚动，不用逐帧计算。 */
export function findCommentLayer(editor: Editor): HTMLElement | null {
  return editor.view.dom.closest('.scroll-content-wrapper')?.querySelector<HTMLElement>(':scope > .annotation-layer') ?? null
}
