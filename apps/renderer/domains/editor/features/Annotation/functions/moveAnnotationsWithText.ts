import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import type { MarkdownAnnotation } from '@app/schemas'
import type { AnnotationAnchors } from '../definitions/annotationAnchor'
import { findChangedRoots, readRootId } from './annotationAnchors'
import { readRootAnnotations } from './annotationDocumentState'

/** 被合掉的段落，原来的文字现在在哪；整段连字一起删掉时返回 null。 */
function findSurvivingPosition(root: ProseMirrorNode, position: number, mapping: Mapping): number | null {
  const content = root.firstChild
  if (!content?.isTextblock) return null
  const start = position + 2
  // 空段落没有字可看，只看它的位置是否还在：向上合并时留在接缝处，整段删除时落在被删范围中间。
  if (content.content.size === 0) {
    const mapped = mapping.mapResult(start, 1)
    return mapped.deletedAcross ? null : mapped.pos
  }
  const from = mapping.map(start, 1)
  return from < mapping.map(start + content.content.size, -1) ? from : null
}

/**
 * 拆段、合段之后，让批注回到它说的那几个字所在的段落。
 *
 * 批注存在根块属性上，拆段时留在前一段、合段时随后一段的节点一起消失。这里把它们移过去，
 * 作为同一次编辑的一部分，撤销时一起还原。连字一起删掉的段落，批注随之删除。
 */
export function moveAnnotationsWithText(
  transactions: readonly Transaction[],
  before: ProseMirrorNode,
  state: EditorState,
  anchors: AnnotationAnchors,
): Transaction | null {
  const mapping = new Mapping(transactions.flatMap(transaction => [...transaction.mapping.maps]))
  const changed = findChangedRoots(before, state.doc)
  const annotationsByIndex = new Map(changed.after.map(root => [root.index, [...readRootAnnotations(root.node)]]))
  const present = new Set([...annotationsByIndex.values()].flat().map(annotation => annotation.id))
  const remaining = new Set(changed.after.map(root => readRootId(root.node)))
  const touched = new Set<number>()

  const moveTo = (annotation: MarkdownAnnotation, position: number) => {
    const index = state.doc.resolve(position).index(0)
    const target = annotationsByIndex.get(index)
    if (!target) return
    target.push(annotation)
    touched.add(index)
  }

  for (const root of changed.after) {
    const own = annotationsByIndex.get(root.index) ?? []
    const left = own.filter(annotation => {
      const range = anchors.get(annotation.id)?.range
      return range && (range.from < root.position || range.from >= root.position + root.node.nodeSize)
    })
    if (left.length === 0) continue
    annotationsByIndex.set(root.index, own.filter(annotation => !left.includes(annotation)))
    touched.add(root.index)
    for (const annotation of left) {
      const range = anchors.get(annotation.id)?.range
      if (range) moveTo(annotation, range.from)
    }
  }

  for (const root of changed.before) {
    if (remaining.has(readRootId(root.node))) continue
    const annotations = readRootAnnotations(root.node).filter(annotation => !present.has(annotation.id))
    if (annotations.length === 0) continue
    const surviving = findSurvivingPosition(root.node, root.position, mapping)
    for (const annotation of annotations) {
      const position = anchors.get(annotation.id)?.range?.from ?? surviving
      if (position !== null) moveTo(annotation, position)
    }
  }

  if (touched.size === 0) return null
  const transaction = state.tr
  for (const root of changed.after) {
    if (touched.has(root.index)) transaction.setNodeAttribute(root.position, 'annotations', annotationsByIndex.get(root.index) ?? [])
  }
  return transaction
}
