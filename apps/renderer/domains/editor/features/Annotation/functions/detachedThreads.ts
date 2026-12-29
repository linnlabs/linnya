import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { sortPlacedCommentThreads, type DocumentCommentThread } from '@app/schemas'
import { readRootId } from './annotationAnchors'

type Threads = readonly DocumentCommentThread[]

function readBlockIds(doc: ProseMirrorNode): ReadonlySet<string | null> {
  const ids = new Set<string | null>()
  doc.forEach(root => ids.add(readRootId(root)))
  return ids
}

/** 与后端列出时同一个顺序：没有内容先后可言，按写的先后。 */
export const sortDetachedThreads = (threads: Threads): Threads => (
  sortPlacedCommentThreads(threads.map(thread => ({ thread, order: 0, start: 0 })))
)

const detach = (thread: DocumentCommentThread): DocumentCommentThread => ({ ...thread, anchor: 'deleted' })

/**
 * 正文变化以后，哪些讨论成了“内容已删除”。
 *
 * 和后端转存时一样只看段落：段落没了才算；段落还在、批注没了，是评论自己被删。怎么没的都一样，
 * 所以用户删除、接受删除、拒绝新增、别处的更新和恢复历史都不用另外处理。没有变化时返回原来的数组。
 */
export function followDetachedThreads(input: {
  readonly detached: Threads
  /** 变化前正文里的讨论。名称和原文从这里留下，和删除前显示的一致。 */
  readonly previous: Threads
  readonly placed: Threads
  readonly doc: ProseMirrorNode
}): Threads {
  const { detached, previous, placed, doc } = input
  const present = new Set(placed.map(thread => thread.id))
  const kept = detached.filter(thread => !present.has(thread.id))
  const missing = previous.filter(thread => !present.has(thread.id))
  if (missing.length === 0) return kept.length === detached.length ? detached : kept
  const blockIds = readBlockIds(doc)
  const lost = missing.filter(thread => !blockIds.has(thread.target.part))
  if (lost.length === 0) return kept.length === detached.length ? detached : kept
  return sortDetachedThreads([...kept, ...lost.map(detach)])
}

/** 后端那份换上屏幕上已经显示的名称和原文：后端取的是上次保存时的文字，换过去会在眼前变一下。 */
export function keepShownTarget(stored: DocumentCommentThread, shown: DocumentCommentThread | undefined): DocumentCommentThread {
  const thread = shown ? { ...stored, anchor: 'deleted' as const, target: shown.target } : detach(stored)
  return shown && JSON.stringify(shown) === JSON.stringify(thread) ? shown : thread
}

export interface MergedDetachedThreads {
  readonly threads: Threads
  /** 转存时记下屏幕上合好的讨论，别处删掉的记为 null，撤销带回段落时也沿用这个结果。 */
  readonly changes: ReadonlyMap<string, DocumentCommentThread | null>
  /** 后端还把它们算在正文里，要等这次删除存进去才会转存。 */
  readonly awaitingSave: boolean
}

/** 后端读回来的全部讨论，与编辑器自己知道的合成一份。正文里有的一律以正文为准，不在结果里。 */
export function mergeStoredThreads(input: {
  readonly detached: Threads
  readonly stored: Threads
  readonly placed: Threads
  readonly doc: ProseMirrorNode
  /** 后端存过这一条。没存过的（刚写完、还没来得及保存）读不到，不等于被删掉。 */
  readonly wasStored: (threadId: string) => boolean
  /** 用户在编辑器里删掉了，可能还没保存。 */
  readonly wasRemoved: (threadId: string) => boolean
}): MergedDetachedThreads {
  const { detached, stored, placed, doc, wasStored, wasRemoved } = input
  const shown = new Map(detached.map(thread => [thread.id, thread]))
  const present = new Set(placed.map(thread => thread.id))
  const threads: DocumentCommentThread[] = []
  const changes = new Map<string, DocumentCommentThread | null>()
  let blockIds: ReadonlySet<string | null> | undefined
  let awaitingSave = false
  for (const thread of stored) {
    const { id } = thread
    if (present.has(id)) continue
    const local = shown.get(id)
    if (!local && wasRemoved(id)) continue
    if (thread.anchor === 'deleted') {
      // 合并时已知是后端转存的讨论，直接登记，避免每条再搜一遍完整列表。
      const merged = keepShownTarget(thread, local)
      threads.push(merged)
      changes.set(id, merged)
    } else {
      // 后端还没收到删段时，以本地讨论为准。首次补读只有转存项，无需索引全文。
      if (local) threads.push(local)
      blockIds ??= readBlockIds(doc)
      if (!blockIds.has(thread.target.part)) awaitingSave = true
    }
  }
  if (detached.length) {
    const listed = new Set(stored.map(thread => thread.id))
    for (const thread of detached) {
      if (listed.has(thread.id)) continue
      if (wasStored(thread.id)) changes.set(thread.id, null)
      else threads.push(thread)
    }
  }
  return { threads: sortDetachedThreads(threads), changes, awaitingSave }
}
