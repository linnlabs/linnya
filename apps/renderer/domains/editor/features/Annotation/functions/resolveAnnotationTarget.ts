import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { AllSelection, NodeSelection, TextSelection, type EditorState } from '@tiptap/pm/state'
import { captureDocumentCommentQuote, type DocumentCommentQuote } from '@app/schemas'
import { readRootId } from './annotationAnchors'
import { readBaselineText, readTextOffset } from './displayedBlockText'

/** 要批注哪里：有 `quote` 是段落里的几个字，没有是整段。 */
export interface AnnotationTarget {
  readonly blockId: string
  readonly quote?: DocumentCommentQuote
}

/** 只有文字选区，或单独选中的一个行内公式、引用，才能说清是“哪几个字”；整块、多个单元格都归到整块。 */
function selectsText(state: EditorState): boolean {
  const { selection } = state
  if (selection instanceof NodeSelection) return selection.node.isInline
  return !selection.empty && (selection instanceof TextSelection || selection instanceof AllSelection)
}

interface TextEdge {
  readonly index: number
  readonly offset: number
}

function readSelectedText(root: ProseMirrorNode, from: number, to: number): { start: number; text: string } | null {
  const baseline = readBaselineText(root)
  if (!baseline) return null
  const start = from <= 0 ? 0 : readTextOffset(baseline, from)
  const end = to >= root.nodeSize ? baseline.text.length : readTextOffset(baseline, to)
  return { start, text: baseline.text.slice(start, end) }
}

/**
 * 当前选区要批注哪里。
 *
 * 两头的空白和换行收掉，停在段尾、段首的一头收到有字的那一段，否则批注会挂到用户没有选中的段落上。
 * 跨段时挂在第一段。选区从代码块、图片这类没有可选文字的块开始，或只选到待审新增的字时，批注整块。
 */
export function resolveAnnotationTarget(state: EditorState): AnnotationTarget | null {
  const { doc, selection } = state
  const first = selection.$from.index(0)
  const wholeBlock = (index: number): AnnotationTarget | null => {
    const root = doc.maybeChild(index)
    const blockId = root && readRootId(root)
    return blockId ? { blockId } : null
  }
  if (!selectsText(state)) return wholeBlock(first)

  let position = selection.$from.posAtIndex(first, 0)
  let start: TextEdge | null = null
  let end: TextEdge | null = null
  for (let index = first; index < doc.childCount && position < selection.to; index += 1) {
    const root = doc.child(index)
    const selected = readSelectedText(root, selection.from - position, selection.to - position)
    position += root.nodeSize
    if (!selected) {
      if (!start) return wholeBlock(index)
      continue
    }
    const text = selected.text.trim()
    if (!text) continue
    const leading = selected.text.length - selected.text.trimStart().length
    start ??= { index, offset: selected.start + leading }
    end = { index, offset: selected.start + leading + text.length }
  }
  if (!start || !end) return wholeBlock(first)
  const target = wholeBlock(start.index)
  const base = start.index
  return target && {
    ...target,
    quote: captureDocumentCommentQuote(block => {
      const root = doc.maybeChild(base + block)
      return root ? readBaselineText(root)?.text ?? null : null
    }, { start: start.offset, end: { block: end.index - base, offset: end.offset } }),
  }
}
