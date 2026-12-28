import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import type { DocumentCommentQuote, MarkdownAnnotation } from '@app/schemas'
import type { AnnotationAnchors } from '../definitions/annotationAnchor'
import { readRootId } from './annotationAnchors'
import { readRootAnnotations } from './annotationDocumentState'
import { captureTargetQuote } from './annotationQuote'
import { readBaselineText } from './displayedBlockText'
import { sameValue } from './mergeAnnotation'

type Quotes = ReadonlyMap<string, DocumentCommentQuote>

function readRootText(root: ProseMirrorNode | null): string | null {
  return root ? readBaselineText(root)?.text ?? null : null
}

/**
 * 按将要保存的正文 `target` 算出每条批注现在的原文。
 * 原文找不到、只找回一半的不在结果里：存着的那份是以后还能找回来的唯一依据，不能用猜的覆盖。
 */
export function readCurrentQuotes(doc: ProseMirrorNode, anchors: AnnotationAnchors, target: ProseMirrorNode): Quotes {
  const indexById = new Map<string, number>()
  target.forEach((root, _position, index) => {
    const id = readRootId(root)
    if (id !== null) indexById.set(id, index)
  })
  const quotes = new Map<string, DocumentCommentQuote>()
  for (const anchor of anchors.values()) {
    if (anchor.kind !== 'annotation' || !anchor.attached || !anchor.range || !anchor.intact) continue
    const quote = captureTargetQuote(doc, anchor.range, {
      doc: target, indexById, textAt: index => readRootText(target.maybeChild(index)),
    })
    if (quote) quotes.set(anchor.id, quote)
  }
  return quotes
}

/** 换上新的原文；没有变化时返回同一个数组，调用方据此判断要不要写。 */
function replaceQuotes(annotations: readonly MarkdownAnnotation[], quotes: Quotes): readonly MarkdownAnnotation[] {
  let changed = false
  const next = annotations.map(annotation => {
    const quote = quotes.get(annotation.id)
    if (!annotation.quote || !quote || sameValue(annotation.quote, quote)) return annotation
    changed = true
    return { ...annotation, quote }
  })
  return changed ? next : annotations
}

function mapRoots(doc: ProseMirrorNode, map: (root: ProseMirrorNode) => readonly MarkdownAnnotation[]): ProseMirrorNode {
  let changed = false
  const roots = doc.content.content.map(root => {
    const annotations = map(root)
    if (annotations === readRootAnnotations(root)) return root
    changed = true
    return root.type.create({ ...root.attrs, annotations }, root.content, root.marks)
  })
  return changed ? doc.copy(Fragment.fromArray(roots)) : doc
}

export function applyQuotes(doc: ProseMirrorNode, quotes: Quotes): ProseMirrorNode {
  return quotes.size === 0 ? doc : mapRoots(doc, root => replaceQuotes(readRootAnnotations(root), quotes))
}

/** 把变了的原文写进编辑器；没有一条变化时返回 null，不产生空事务。 */
export function createQuoteTransaction(state: EditorState, quotes: Quotes): Transaction | null {
  const transaction = state.tr
  state.doc.forEach((root, position) => {
    const annotations = readRootAnnotations(root)
    const next = replaceQuotes(annotations, quotes)
    if (next !== annotations) transaction.setNodeAttribute(position, 'annotations', next)
  })
  return transaction.docChanged ? transaction : null
}
