import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { toMarkdownAnnotationReply, type DocumentCommentThread, type MarkdownAnnotation } from '@app/schemas'
import { findChangedRoots, isHistoryTransaction, readRootId } from './annotationAnchors'
import { readRootAnnotations } from './annotationDocumentState'

interface LedgerEntry {
  readonly blockId: string
  readonly annotation: MarkdownAnnotation
  /** 评论自己被删掉了；随段落一起消失的不算，段落回来时它也要回来。 */
  readonly removed: boolean
}

/** 每条批注最新的样子和所在的段落。 */
export type AnnotationLedger = ReadonlyMap<string, LedgerEntry>

export function createAnnotationLedger(doc: ProseMirrorNode): AnnotationLedger {
  const ledger = new Map<string, LedgerEntry>()
  doc.forEach(root => {
    const blockId = readRootId(root)
    if (blockId === null) return
    for (const annotation of readRootAnnotations(root)) ledger.set(annotation.id, { blockId, annotation, removed: false })
  })
  return ledger
}

export function updateAnnotationLedger(
  ledger: AnnotationLedger, transaction: Transaction, before: ProseMirrorNode,
): AnnotationLedger {
  const changed = findChangedRoots(before, transaction.doc)
  if (![...changed.before, ...changed.after].some(root => readRootAnnotations(root.node).length > 0)) return ledger
  const history = isHistoryTransaction(transaction)
  const next = new Map(ledger)
  const present = new Set<string>()
  const remaining = new Set<string>()
  for (const root of changed.after) {
    const blockId = readRootId(root.node)
    if (blockId === null) continue
    remaining.add(blockId)
    for (const annotation of readRootAnnotations(root.node)) {
      present.add(annotation.id)
      const known = next.get(annotation.id)
      // 撤销写回来的是旧的评论内容，只取它的位置。
      if (history && known) next.set(annotation.id, { ...known, blockId })
      else next.set(annotation.id, { blockId, annotation, removed: false })
    }
  }
  if (history) return next
  for (const root of changed.before) {
    const blockId = readRootId(root.node)
    if (blockId === null || !remaining.has(blockId)) continue
    for (const annotation of readRootAnnotations(root.node)) {
      if (!present.has(annotation.id)) next.set(annotation.id, { blockId, annotation, removed: true })
    }
  }
  return next
}

/**
 * 同一份文档在别处更新后接着用原来的账本：剪走还没粘贴的、随段落没了的那几条，新正文里读不出来。
 * 段落还在、批注没了的，是别处删掉的，记成已删除。
 */
export function carryAnnotationLedger(previous: AnnotationLedger, doc: ProseMirrorNode): AnnotationLedger {
  const next = new Map(createAnnotationLedger(doc))
  const blockIds = new Set<string | null>()
  doc.forEach(root => blockIds.add(readRootId(root)))
  for (const [id, entry] of previous) {
    if (!next.has(id)) next.set(id, { ...entry, removed: entry.removed || blockIds.has(entry.blockId) })
  }
  return next
}

/** 把评论表里的样子写回批注。没有变化时返回原来那份；来源、原文等评论表里没有的信息留着。 */
function applyStoredThread(annotation: MarkdownAnnotation, thread: DocumentCommentThread): MarkdownAnnotation {
  const replies = thread.replies.map(reply => {
    const known = annotation.replies.find(({ id }) => id === reply.id)
    if (!known) return toMarkdownAnnotationReply(reply)
    return known.content === reply.body ? known : { ...known, content: reply.body }
  })
  const sameReplies = replies.length === annotation.replies.length
    && replies.every((reply, index) => reply === annotation.replies[index])
  const sameState = (annotation.state === 'resolved') === (thread.resolvedAt !== null)
  if (sameReplies && sameState && annotation.content === thread.body) return annotation
  return {
    ...annotation,
    content: thread.body,
    replies,
    updatedAt: new Date().toISOString(),
    ...(sameState ? {} : {
      state: thread.resolvedAt === null ? 'confirmed' : 'resolved',
      resolvedAt: thread.resolvedAt === null ? null : new Date(thread.resolvedAt).toISOString(),
    }),
  }
}

/**
 * 段落没了的评论在评论表里改过以后记下来，撤销把段落带回来时就是最新的样子；`null` 是已经删掉。
 * 账本里没有的不用记：它们在打开文档之前就没了段落，撤销带不回来。没有变化时返回同一份。
 */
export function recordStoredThreads(
  ledger: AnnotationLedger, changes: ReadonlyMap<string, DocumentCommentThread | null>,
): AnnotationLedger {
  const next = new Map(ledger)
  let changed = false
  for (const [id, thread] of changes) {
    const entry = ledger.get(id)
    if (!entry) continue
    const annotation = thread ? applyStoredThread(entry.annotation, thread) : entry.annotation
    if (annotation === entry.annotation && entry.removed === (thread === null)) continue
    next.set(id, { ...entry, annotation, removed: thread === null })
    changed = true
  }
  return changed ? next : ledger
}

/**
 * 撤销、重做只该动正文。评论存在段落属性上，撤销拆合段或整段删除会把当时的整项属性写回来，
 * 这里按最新的样子改回：后来写的评论和回复补上，已经删掉的不复活。
 */
export function settleAnnotationsAfterHistory(state: EditorState, ledger: AnnotationLedger): Transaction | null {
  const missing = new Map([...ledger].filter(([, entry]) => !entry.removed))
  state.doc.forEach(root => { for (const annotation of readRootAnnotations(root)) missing.delete(annotation.id) })
  const transaction = state.tr
  state.doc.forEach((root, position) => {
    const blockId = readRootId(root)
    const stored = readRootAnnotations(root)
    const settled = stored.filter(annotation => !ledger.get(annotation.id)?.removed)
      .map(annotation => ledger.get(annotation.id)?.annotation ?? annotation)
    for (const entry of missing.values()) if (entry.blockId === blockId) settled.push(entry.annotation)
    if (JSON.stringify(settled) !== JSON.stringify(stored)) {
      transaction.setNodeAttribute(position, 'annotations', settled)
    }
  })
  return transaction.docChanged ? transaction : null
}
