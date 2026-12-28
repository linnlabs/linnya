import type { Editor } from '@tiptap/core'
import { hydrateRootBlockForInteraction } from '../../RenderVirtualization'
import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot'
import { readAnnotationAnchors } from '../extensions/AnnotationAnchorExtension'

/** 停在窗格上方约三分之一处：上下文都看得到，下方也放得下打开的卡片。 */
const REVEAL_VIEWPORT_RATIO = 1 / 3

/**
 * 把正文滚到评论说的那几个字，没有选字或原文已改动的滚到那一段。已经整个看得见时不动。
 * 不改选区也不抢焦点：从右侧列表逐条往下看时，键盘焦点要留在列表里。
 */
export async function revealAnnotation(editor: Editor, annotationId: string, blockId: string): Promise<boolean> {
  const hydrated = await hydrateRootBlockForInteraction(editor, blockId)
  if (!hydrated.ok || hydrated.pos === undefined || editor.isDestroyed) return false
  const block = editor.view.nodeDOM(hydrated.pos)
  const viewport = resolveEditorScrollRoot(editor)
  if (!(block instanceof HTMLElement) || !viewport) return false
  const range = readAnnotationAnchors(editor.state).get(annotationId)?.range
  const target = range ? editor.view.coordsAtPos(range.from) : block.getBoundingClientRect()
  const bounds = viewport.getBoundingClientRect()
  if (target.top >= bounds.top && target.bottom <= bounds.bottom) return true
  viewport.scrollTo({
    top: Math.max(0, viewport.scrollTop + target.top - bounds.top - bounds.height * REVEAL_VIEWPORT_RATIO),
    behavior: 'smooth',
  })
  return true
}
