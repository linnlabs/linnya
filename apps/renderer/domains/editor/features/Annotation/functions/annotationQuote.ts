import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import {
  captureDocumentCommentQuote,
  locateDocumentCommentQuote,
  type DocumentCommentQuote,
} from '@app/schemas'
import type { AnnotationRange } from '../definitions/annotationAnchor'
import {
  alignDisplayedText,
  includeReplacementText,
  readBaselineText,
  readTextOffset,
  readTextPosition,
  type DisplayedText,
} from './displayedBlockText'

/** 范围落在哪个根块、从根块起点算在哪里。 */
interface RootOffset {
  readonly index: number
  readonly offset: number
}

function readRootOffset(doc: ProseMirrorNode, position: number): RootOffset | null {
  const resolved = doc.resolve(position)
  return resolved.depth === 0 ? null : { index: resolved.index(0), offset: position - resolved.before(1) }
}

/** `textOf` 给出文档里第几个根块按哪一版正文来记；两头换算到同一版后再截取原文。 */
function captureQuote(
  doc: ProseMirrorNode,
  range: AnnotationRange,
  textOf: (rootIndex: number) => { readonly text: DisplayedText; readonly index: number } | null,
  readBlock: (index: number) => string | null,
): DocumentCommentQuote | null {
  const from = readRootOffset(doc, range.from)
  const to = readRootOffset(doc, range.to)
  if (!from || !to) return null
  const first = textOf(from.index)
  const last = from.index === to.index ? first : textOf(to.index)
  if (!first || !last || last.index < first.index) return null
  const start = readTextOffset(first.text, from.offset)
  const end = { block: last.index - first.index, offset: readTextOffset(last.text, to.offset) }
  // 开头那一段里已经没有选中的字，或结尾停在段首：这不再是用户当时选的那几个字。
  if (end.offset === 0 || (end.block === 0 ? end.offset <= start : start >= first.text.text.length)) return null
  return captureDocumentCommentQuote(block => readBlock(first.index + block), { start, end })
}

/** 按编辑器里现在的正文记下这个范围；里面没有可以评论的字时返回 null。 */
export function captureDisplayedQuote(doc: ProseMirrorNode, range: AnnotationRange): DocumentCommentQuote | null {
  return captureQuote(doc, range, index => {
    const text = readBaselineText(doc.child(index))
    return text && { text, index }
  }, index => {
    const root = doc.maybeChild(index)
    return root ? readBaselineText(root)?.text ?? null : null
  })
}

/** 保存用的另一版正文，按根块编号查；同一次保存里多条批注共用。 */
export interface QuoteTarget {
  readonly doc: ProseMirrorNode
  readonly indexById: ReadonlyMap<string, number>
  readonly textAt: (index: number) => string | null
}

/**
 * 按将要保存的那一版正文记下这个范围。正文可能与屏幕显示不同（有待审修订，或正要接受其中几处），
 * 所以先逐字对齐再取下标；对不上时返回 null，由调用方保留原来的 `quote`。
 */
export function captureTargetQuote(
  doc: ProseMirrorNode,
  range: AnnotationRange,
  target: QuoteTarget,
): DocumentCommentQuote | null {
  const from = readRootOffset(doc, range.from)
  const to = readRootOffset(doc, range.to)
  if (!from || !to) return null
  const start = includeReplacementText(doc.child(from.index), from.offset,
    from.index === to.index ? to.offset : doc.child(from.index).nodeSize)
  const end = from.index === to.index ? start : includeReplacementText(doc.child(to.index), 0, to.offset)
  return captureQuote(doc, {
    from: range.from - from.offset + start.from,
    to: range.to - to.offset + end.to,
  }, rootIndex => {
    const root = doc.child(rootIndex)
    const index = typeof root.attrs.id === 'string' ? target.indexById.get(root.attrs.id) : undefined
    const text = index === undefined ? null : target.textAt(index)
    const aligned = text === null ? null : alignDisplayedText(root, text)
    return aligned && index !== undefined ? { text: aligned, index } : null
  }, target.textAt)
}

/** 在第 `index` 个根块起的正文里找回原文，返回文档位置。 */
export function locateQuote(
  doc: ProseMirrorNode,
  index: number,
  rootPosition: number,
  quote: DocumentCommentQuote,
): { readonly range: AnnotationRange; readonly intact: boolean } | null {
  const textAt = (block: number) => {
    const root = doc.maybeChild(index + block)
    return root ? readBaselineText(root) : null
  }
  const match = locateDocumentCommentQuote(block => textAt(block)?.text ?? null, quote)
  const first = match && textAt(0)
  const last = match && textAt(match.end.block)
  if (!match || !first || !last) return null
  let lastPosition = rootPosition
  for (let block = 0; block < match.end.block; block += 1) lastPosition += doc.child(index + block).nodeSize
  const from = readTextPosition(first, match.start, 'start')
  const to = readTextPosition(last, match.end.offset, 'end')
  if (from === null || to === null) return null
  return { range: { from: rootPosition + from, to: lastPosition + to }, intact: match.intact }
}
