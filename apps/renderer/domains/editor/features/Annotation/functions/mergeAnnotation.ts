import type { MarkdownAnnotation, MarkdownAnnotationReply } from '@app/schemas'

/** 都由同一个 schema 解析得来，字段顺序一致，可以直接比内容。 */
export function sameValue(left: unknown, right: unknown): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right)
}

/** 只有一边改过就用改过的；两边都改了用本地的，另一边写的文字由 `keepReplacedText` 留下。 */
export function pickChanged<Value>(base: Value, local: Value, remote: Value): Value {
  return sameValue(local, base) ? remote : local
}

/**
 * 同一句话两边改成了不同的样子：保留用户本地的，别处那一版作为一条回复留在这条讨论里，两版都看得到。
 * 编号由原来的编号和改动时间得出：保存失败后会再合并一次，不能每次多出一条。
 */
function keepReplacedText(
  base: MarkdownAnnotationReply, local: MarkdownAnnotationReply, remote: MarkdownAnnotationReply, remoteUpdatedAt: string,
): MarkdownAnnotationReply[] {
  if ([local.content, remote.content].includes(base.content) || local.content === remote.content) return []
  return [{
    id: `${remote.id}-${Date.parse(remoteUpdatedAt)}`,
    content: remote.content,
    author: remote.author,
    createdAt: remoteUpdatedAt,
    ...(remote.meta ? { meta: remote.meta } : {}),
  }]
}

function mergeReplies(
  base: MarkdownAnnotation, local: MarkdownAnnotation, remote: MarkdownAnnotation,
): readonly MarkdownAnnotationReply[] {
  if (sameValue(local.replies, base.replies)) return remote.replies
  if (sameValue(remote.replies, base.replies)) return local.replies
  const read = (annotation: MarkdownAnnotation) => new Map(annotation.replies.map(reply => [reply.id, reply]))
  const [before, left, right] = [read(base), read(local), read(remote)]
  return [...new Set([...before.keys(), ...right.keys(), ...left.keys()])].flatMap(id => {
    const [known, mine, theirs] = [before.get(id), left.get(id), right.get(id)]
    const survivor = mine ?? theirs
    if (!survivor) return []
    if (!known) return [survivor]
    if (mine && theirs) {
      return [
        { ...theirs, content: pickChanged(known.content, mine.content, theirs.content) },
        ...keepReplacedText(known, mine, theirs, remote.updatedAt),
      ]
    }
    // 一边删掉、一边改了字：改过的字留下。
    return survivor.content === known.content ? [] : [survivor]
  }).sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
}

/** 相对 `base` 写了新的话：改了文字，或者有新的、改过的回复。标为已解决和原文移动不算。 */
export function hasNewText(base: MarkdownAnnotation, annotation: MarkdownAnnotation): boolean {
  return annotation.content !== base.content || annotation.replies.some(reply => (
    base.replies.find(({ id }) => id === reply.id)?.content !== reply.content
  ))
}

/** 两边都还在的一条讨论。改的不是同一处就都留下，回复按编号合并。 */
export function mergeAnnotation(
  base: MarkdownAnnotation, local: MarkdownAnnotation, remote: MarkdownAnnotation,
): MarkdownAnnotation {
  if (sameValue(local, base)) return remote
  if (sameValue(remote, base)) return local
  const resolution = pickChanged(
    { state: base.state, resolvedAt: base.resolvedAt },
    { state: local.state, resolvedAt: local.resolvedAt },
    { state: remote.state, resolvedAt: remote.resolvedAt },
  )
  const quote = pickChanged(base.quote, local.quote, remote.quote)
  return {
    ...remote,
    ...resolution,
    content: pickChanged(base.content, local.content, remote.content),
    updatedAt: Date.parse(local.updatedAt) > Date.parse(remote.updatedAt) ? local.updatedAt : remote.updatedAt,
    replies: [...mergeReplies(base, local, remote), ...keepReplacedText(base, local, remote, remote.updatedAt)],
    ...(quote ? { quote } : {}),
  }
}
