import type { DocumentCommentThread } from '@app/schemas'

type ThreadsByBlock = ReadonlyMap<string, readonly DocumentCommentThread[]>

/** 按段落归组，只留未解决、段落还在的。没变的组沿用原来的数组：改一条评论不该让所有卡片重新渲染、重新量高度。 */
export function groupCommentThreads(
  threads: readonly DocumentCommentThread[], previous: ThreadsByBlock | undefined,
): ThreadsByBlock {
  const groups = new Map<string, DocumentCommentThread[]>()
  for (const thread of threads) {
    if (thread.resolvedAt !== null || thread.anchor === 'deleted') continue
    const group = groups.get(thread.target.part)
    if (group) group.push(thread)
    else groups.set(thread.target.part, [thread])
  }
  return new Map([...groups].map(([blockId, group]) => {
    const before = previous?.get(blockId)
    const unchanged = before?.length === group.length && group.every((thread, index) => thread === before[index])
    return [blockId, unchanged ? before : group]
  }))
}
