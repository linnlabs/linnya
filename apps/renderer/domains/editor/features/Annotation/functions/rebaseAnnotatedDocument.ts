import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { DocumentCommentCommand, MarkdownAnnotation } from '@app/schemas'
import { rebaseEditorDocument } from '../../../functions/rebaseEditorDocument'
import { readRootId } from './annotationAnchors'
import { readRootAnnotations } from './annotationDocumentState'
import { readBaselineText } from './displayedBlockText'
import { hasNewText, mergeAnnotation, pickChanged, sameValue } from './mergeAnnotation'

interface PlacedAnnotation {
  readonly blockId: string
  readonly annotation: MarkdownAnnotation
}

/** 一份正文里的段落和批注，都按编号取。 */
interface AnnotatedDocument {
  readonly roots: ReadonlyMap<string, ProseMirrorNode>
  readonly annotations: ReadonlyMap<string, PlacedAnnotation>
}

/** 一条批注的三方：`null` 是没有。`merged` 是合并的结果。 */
interface MergedAnnotation {
  readonly base: PlacedAnnotation | null
  readonly local: PlacedAnnotation | null
  readonly remote: PlacedAnnotation | null
  readonly merged: PlacedAnnotation
}

interface AnnotationMerge {
  readonly base: AnnotatedDocument
  readonly local: AnnotatedDocument
  readonly remote: AnnotatedDocument
  readonly items: readonly MergedAnnotation[]
}

/** 段落在别处没了，本地还没存的改动要写到评论表里那一条上。 */
export type DetachedAnnotationChange = Extract<DocumentCommentCommand, { type: 'reply' | 'edit' | 'delete' | 'set_resolved' }>

export interface RebasedDocument {
  readonly document: ProseMirrorNode
  readonly detachedChanges: readonly DetachedAnnotationChange[]
}

function readDocument(doc: ProseMirrorNode): AnnotatedDocument {
  const roots = new Map<string, ProseMirrorNode>()
  const annotations = new Map<string, PlacedAnnotation>()
  doc.forEach(root => {
    const blockId = readRootId(root)
    if (blockId === null) return
    roots.set(blockId, root)
    for (const annotation of readRootAnnotations(root)) annotations.set(annotation.id, { blockId, annotation })
  })
  return { roots, annotations }
}

/** 换掉各段的批注，正文不动；没有变化的段落沿用原来的节点。 */
function replaceAnnotations(
  doc: ProseMirrorNode, read: (root: ProseMirrorNode) => readonly MarkdownAnnotation[],
): ProseMirrorNode {
  let changed = false
  const roots = doc.content.content.map(root => {
    const annotations = read(root)
    if (sameValue(annotations, readRootAnnotations(root))) return root
    changed = true
    return root.type.create({ ...root.attrs, annotations }, root.content, root.marks)
  })
  return changed ? doc.copy(Fragment.fromArray(roots)) : doc
}

function mergeAnnotations(baseDoc: ProseMirrorNode, localDoc: ProseMirrorNode, remoteDoc: ProseMirrorNode): AnnotationMerge {
  const [base, local, remote] = [baseDoc, localDoc, remoteDoc].map(readDocument)
  const items: MergedAnnotation[] = []
  for (const id of new Set([...base.annotations.keys(), ...remote.annotations.keys(), ...local.annotations.keys()])) {
    const before = base.annotations.get(id) ?? null
    const read = (side: AnnotatedDocument): PlacedAnnotation | null => side.annotations.get(id)
      // 段落整个没了，批注跟着走，不等于这一边删了批注。
      ?? (before && !side.roots.has(before.blockId) ? before : null)
    const mine = read(local)
    const theirs = read(remote)
    const add = (merged: PlacedAnnotation) => items.push({
      base: before, local: local.annotations.get(id) ?? null, remote: remote.annotations.get(id) ?? null, merged,
    })
    const survivor = mine ?? theirs
    if (!survivor) continue
    if (mine && theirs) {
      // 基线里没有、两边却都有：上次已经存进去、结果没有送回来。回复仍按编号合，不重复。
      const origin = before ?? { ...theirs, annotation: { ...theirs.annotation, replies: [] } }
      add({
        blockId: pickChanged(origin.blockId, mine.blockId, theirs.blockId),
        annotation: mergeAnnotation(origin.annotation, mine.annotation, theirs.annotation),
      })
    } else if (!before || hasNewText(before.annotation, survivor.annotation)) {
      // 一边删掉讨论、另一边又写了话：删的人没看到那句话，整条留下。
      add(survivor)
    }
  }
  return { base, local, remote, items }
}

const readText = (root: ProseMirrorNode | undefined): string | null => (root ? readBaselineText(root)?.text ?? null : null)

/** 把合并好的批注放到 `body` 的各段上；段落不在的不放。 */
function placeAnnotations(body: ProseMirrorNode, { base, local, remote, items }: AnnotationMerge): ProseMirrorNode {
  const target = readDocument(body).roots
  const byBlock = new Map<string, MarkdownAnnotation[]>()
  for (const item of items) {
    const { annotation } = item.merged
    const blockId = [item.merged, item.remote, item.local].find(place => place && target.has(place.blockId))?.blockId
    if (blockId === undefined) continue
    // 原文是从正文推算出来的，不算两边改了同一处；正文用了别处的那一版时，原文也用别处的。
    const quoted = item.local && item.remote?.annotation.quote && !sameValue(item.local.annotation.quote, item.remote.annotation.quote)
      && readText(local.roots.get(item.local.blockId)) !== readText(target.get(blockId))
      ? { ...annotation, quote: item.remote.annotation.quote } : annotation
    byBlock.set(blockId, [...byBlock.get(blockId) ?? [], quoted])
  }
  return replaceAnnotations(body, root => {
    const blockId = readRootId(root)
    const placed = blockId === null ? undefined : byBlock.get(blockId)
    if (blockId === null || !placed) return []
    // 先后沿用改过的那一边，两边都改了用别处的，本地新写的排在后面。
    const [before, mine, theirs] = [base, local, remote].map(({ roots }) => {
      const known = roots.get(blockId)
      return known ? readRootAnnotations(known).map(({ id }) => id) : []
    })
    const order = sameValue(theirs, before) ? mine : theirs
    const rank = ({ id }: MarkdownAnnotation) => {
      const index = order.indexOf(id)
      return index === -1 ? order.length : index
    }
    return placed.sort((left, right) => rank(left) - rank(right))
  })
}

/** 本地相对基线改了什么，写成对评论表的操作。 */
function describeChanges(base: MarkdownAnnotation, local: MarkdownAnnotation): DetachedAnnotationChange[] {
  const known = new Map(base.replies.map(reply => [reply.id, reply]))
  const kept = new Set(local.replies.map(reply => reply.id))
  return [
    ...(local.content === base.content ? [] : [{ type: 'edit' as const, commentId: local.id, body: local.content }]),
    ...local.replies.flatMap((reply): DetachedAnnotationChange[] => {
      const before = known.get(reply.id)
      if (!before) return [{ type: 'reply', threadId: local.id, commentId: reply.id, body: reply.content }]
      return before.content === reply.content ? [] : [{ type: 'edit', commentId: reply.id, body: reply.content }]
    }),
    ...base.replies.filter(reply => !kept.has(reply.id)).map(reply => ({ type: 'delete' as const, commentId: reply.id })),
    ...(local.state === base.state ? [] : [{
      type: 'set_resolved' as const, threadIds: [local.id], resolved: local.state === 'resolved',
    }]),
  ]
}

/**
 * 把本地草稿与别处的正文合成一份：正文按段落合并，批注按编号合并，互不牵连。
 *
 * 合并正文前先把两边的批注都还原成基线里的，所以批注怎么改都不会让正文报冲突，段落在一边被删、
 * 另一边只改了批注时也照删。只有正文真正冲突时才抛 `DocumentRebaseConflictError`。
 */
export function rebaseAnnotatedDocument(base: ProseMirrorNode, local: ProseMirrorNode, remote: ProseMirrorNode): RebasedDocument {
  if (local.eq(base) || local.eq(remote)) return { document: remote, detachedChanges: [] }
  const merge = mergeAnnotations(base, local, remote)
  const withoutChanges = (doc: ProseMirrorNode) => replaceAnnotations(doc, root => {
    const known = merge.base.roots.get(readRootId(root) ?? '')
    return known ? readRootAnnotations(known) : []
  })
  const document = placeAnnotations(rebaseEditorDocument(base, withoutChanges(local), withoutChanges(remote)), merge)
  const placed = readDocument(document)
  return {
    document,
    detachedChanges: merge.items.flatMap(item => (
      item.base && item.local && !item.remote && !merge.remote.roots.has(item.base.blockId) && !placed.annotations.has(item.merged.annotation.id)
        ? describeChanges(item.base.annotation, item.local.annotation) : []
    )),
  }
}

/**
 * 正文合不起来时，批注仍然合并：`shown` 是本地正文带上合并后的批注，`stored` 是别处的正文带上同一份批注，
 * 可以直接存；存下以后的批注换到基线上（`baseline`），正文的冲突留着，等用户处理。
 */
export function mergeAnnotationsOnly(base: ProseMirrorNode, local: ProseMirrorNode, remote: ProseMirrorNode): {
  readonly shown: ProseMirrorNode
  readonly stored: ProseMirrorNode
  readonly baseline: ProseMirrorNode
} {
  const merge = mergeAnnotations(base, local, remote)
  return {
    shown: placeAnnotations(local, merge),
    stored: placeAnnotations(remote, merge),
    baseline: replaceAnnotations(base, root => {
      // 段落在别处没了的仍用原来的，本地对它的改动才不会被当成已经存过。
      return readRootAnnotations(merge.remote.roots.get(readRootId(root) ?? '') ?? root)
    }),
  }
}
