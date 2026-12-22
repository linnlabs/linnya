import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { MarkdownAnnotation, MarkdownAnnotationReply } from '@app/schemas'
import { readRootId } from './annotationAnchors'
import { readRootAnnotations } from './annotationDocumentState'

/** 一条评论在正文里的位置；`reply` 为 null 表示它就是第一条，即整条讨论。 */
export interface LocatedComment {
  readonly position: number
  readonly blockId: string
  readonly annotations: readonly MarkdownAnnotation[]
  readonly annotation: MarkdownAnnotation
  readonly reply: MarkdownAnnotationReply | null
}

export function locateComment(doc: ProseMirrorNode, commentId: string): LocatedComment | null {
  let located: LocatedComment | null = null
  doc.forEach((root, position) => {
    const blockId = readRootId(root)
    if (located || blockId === null) return
    const annotations = readRootAnnotations(root)
    for (const annotation of annotations) {
      const reply = annotation.replies.find(value => value.id === commentId) ?? null
      if (annotation.id === commentId || reply) {
        located = { position, blockId, annotations, annotation, reply }
        return
      }
    }
  })
  return located
}

/** 删掉的一条评论，和放回原处要知道的事。 */
export interface RemovedComment {
  readonly blockId: string
  /** 原来排在它前面的，近的在后；放回时插到其中还在的最近一条后面。 */
  readonly previousIds: readonly string[]
  readonly content:
    | { readonly kind: 'thread'; readonly annotation: MarkdownAnnotation }
    | { readonly kind: 'reply'; readonly threadId: string; readonly reply: MarkdownAnnotationReply }
}

function idsBefore(list: readonly { readonly id: string }[], id: string): string[] {
  return list.slice(0, list.findIndex(item => item.id === id)).map(item => item.id)
}

export function describeRemovedComment({ blockId, annotations, annotation, reply }: LocatedComment): RemovedComment {
  return reply
    ? { blockId, previousIds: idsBefore(annotation.replies, reply.id), content: { kind: 'reply', threadId: annotation.id, reply } }
    : { blockId, previousIds: idsBefore(annotations, annotation.id), content: { kind: 'thread', annotation } }
}

export function insertAfterPrevious<Item extends { readonly id: string }>(
  list: readonly Item[], item: Item, previousIds: readonly string[],
): Item[] {
  const index = list.reduce((last, value, position) => previousIds.includes(value.id) ? position + 1 : last, 0)
  return [...list.slice(0, index), item, ...list.slice(index)]
}
