export interface CommentGroupBox {
  readonly blockId: string
  /** 所在段落的顶端，从文档最上面算起。 */
  readonly top: number
  readonly height: number
}

/**
 * 每组卡片放在哪。
 *
 * 平时每组与段落顶端对齐，放不下时从上往下依次让开。正在看或正在写的那一组（`heldBlockId`）对齐不动，
 * 挡着它的上面几组往上让，下面的往下让，读的时候卡片才总在它说的那段旁边。
 * 让到文档最上面还不够时，整串往下移：超出顶端的部分滚不过去，就再也点不到了。
 */
export function layoutCommentGroups(
  groups: readonly CommentGroupBox[],
  heldBlockId: string | null,
  gap: number,
): ReadonlyMap<string, number> {
  const tops: number[] = []
  const held = groups.findIndex(group => group.blockId === heldBlockId)
  groups.forEach((group, index) => {
    const previous = index - 1
    const free = previous < 0 ? group.top : tops[previous] + groups[previous].height + gap
    tops.push(index === held ? group.top : Math.max(group.top, free))
  })
  for (let index = held - 1; index >= 0; index -= 1) {
    const limit = tops[index + 1] - gap - groups[index].height
    if (tops[index] <= limit) break
    tops[index] = limit
  }
  groups.forEach((group, index) => {
    const limit = index === 0 ? Math.min(gap, group.top) : tops[index - 1] + groups[index - 1].height + gap
    tops[index] = Math.max(tops[index], limit)
  })
  return new Map(groups.map((group, index) => [group.blockId, tops[index]]))
}
