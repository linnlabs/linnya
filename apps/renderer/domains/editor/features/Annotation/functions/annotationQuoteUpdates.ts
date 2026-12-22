import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import type { DocumentCommentQuote, MarkdownAnnotation } from '@app/schemas'
import { rebaseEditorDocument } from '../../../functions/rebaseEditorDocument'
import type { AnnotationAnchors } from '../definitions/annotationAnchor'
import { readRootId } from './annotationAnchors'
import { readRootAnnotations } from './annotationDocumentState'
import { captureTargetQuote } from './annotationQuote'
import { readBaselineText } from './displayedBlockText'

type Quotes = ReadonlyMap<string, DocumentCommentQuote>

/** 两份都由同一个 schema 解析得来，字段顺序一致，可以直接比内容。 */
function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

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

/**
 * 与远端合并，但不让原文的更新参与冲突判断。
 *
 * 原文是从正文推算出来的：用户只是打了字，远端同时有人回复这条批注，两边并没有改同一件事。
 * 所以合并前先还原成基线里的原文，合并后再把本地算出的换回去；远端也改了这一段正文时以远端的为准。
 */
export function rebaseKeepingQuotes(base: ProseMirrorNode, local: ProseMirrorNode, remote: ProseMirrorNode): ProseMirrorNode {
  const baseAnnotations = new Map<string, MarkdownAnnotation>()
  base.forEach(root => { for (const annotation of readRootAnnotations(root)) baseAnnotations.set(annotation.id, annotation) })
  const updated = new Map<string, { readonly quote: DocumentCommentQuote; readonly text: string | null }>()
  const comparable = mapRoots(local, root => {
    const annotations = readRootAnnotations(root)
    const next = annotations.map(annotation => {
      const before = baseAnnotations.get(annotation.id)
      if (!annotation.quote || !before?.quote || sameValue(annotation.quote, before.quote)) return annotation
      updated.set(annotation.id, { quote: annotation.quote, text: readRootText(root) })
      return { ...annotation, quote: before.quote }
    })
    return next.some((annotation, index) => annotation !== annotations[index]) ? next : annotations
  })
  const merged = rebaseEditorDocument(base, comparable, remote)
  if (updated.size === 0) return merged
  return mapRoots(merged, root => {
    const text = readRootText(root)
    return replaceQuotes(readRootAnnotations(root), new Map([...updated]
      .filter(([, update]) => update.text === text).map(([id, update]) => [id, update.quote])))
  })
}
