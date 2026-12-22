import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import type { StepMap } from '@tiptap/pm/transform'
import type {
  AnnotationAnchor,
  AnnotationAnchors,
  AnnotationDraftAnchor,
  AnnotationRange,
} from '../definitions/annotationAnchor'
import { readRootAnnotations } from './annotationDocumentState'
import { captureDisplayedQuote, locateQuote } from './annotationQuote'

/**
 * 撤销、重做事务的标记，即 prosemirror-history 插件自己的 key。
 * 不用它新版才有的 isHistoryTransaction：界面打包时统一用仓库根目录的 1.4 版，没有这个导出。
 */
const HISTORY_META = 'history$'

/** 是不是撤销、重做；跟着它补上的事务不算。 */
export function isHistoryTransaction(transaction: Transaction): boolean {
  return transaction.getMeta(HISTORY_META) !== undefined
}

interface RootEntry {
  readonly node: ProseMirrorNode
  readonly index: number
  readonly position: number
}

/** 前后两份文档里不同的那几个根块。ProseMirror 不改的节点沿用同一个对象，比较引用就够。 */
export interface ChangedRoots {
  readonly before: readonly RootEntry[]
  readonly after: readonly RootEntry[]
}

export function findChangedRoots(before: ProseMirrorNode, after: ProseMirrorNode): ChangedRoots {
  let start = 0
  let position = 0
  while (start < before.childCount && start < after.childCount && before.child(start) === after.child(start)) {
    position += before.child(start).nodeSize
    start += 1
  }
  let endBefore = before.childCount
  let endAfter = after.childCount
  while (endBefore > start && endAfter > start && before.child(endBefore - 1) === after.child(endAfter - 1)) {
    endBefore -= 1
    endAfter -= 1
  }
  const read = (doc: ProseMirrorNode, end: number) => {
    const entries: RootEntry[] = []
    for (let index = start, at = position; index < end; index += 1) {
      const node = doc.child(index)
      entries.push({ node, index, position: at })
      at += node.nodeSize
    }
    return entries
  }
  return { before: read(before, endBefore), after: read(after, endAfter) }
}

export function readRootId(node: ProseMirrorNode): string | null {
  return typeof node.attrs.id === 'string' ? node.attrs.id : null
}

/** 两份文档里的批注是否一条没变、仍在原来的段落。普通打字都是这种情况，批注列表不用重建。 */
export function hasSameAnnotations(before: ProseMirrorNode, after: ProseMirrorNode): boolean {
  const read = (roots: readonly RootEntry[]) => roots.flatMap(({ node }) => (
    readRootAnnotations(node).map(annotation => ({ blockId: readRootId(node), annotation }))
  ))
  const changed = findChangedRoots(before, after)
  const left = read(changed.before)
  const right = read(changed.after)
  return left.length === right.length && left.every((item, index) => (
    item.annotation === right[index].annotation && item.blockId === right[index].blockId
  ))
}

interface MappedRange {
  readonly range: AnnotationRange | null
  /** 从边上删掉了几个字。撤销会把它们插回到边界外侧，单靠映射接不回来。 */
  readonly shortened: boolean
}

function mapRange(range: AnnotationRange, maps: readonly StepMap[]): MappedRange {
  let { from, to } = range
  let shortened = false
  for (const map of maps) {
    let replaced = false
    // 整个范围被一次换掉时，新文字不是用户当时评论的那几个字，不能让范围缩到它上面。
    map.forEach((start, end) => { if (end > start && start <= from && end >= to) replaced = true })
    if (replaced) return { range: null, shortened: true }
    // 紧挨着两头打的字都不算进来：开头跟着后面的字走，结尾跟着前面的字走。
    const mappedFrom = map.mapResult(from, 1)
    const mappedTo = map.mapResult(to, -1)
    shortened ||= mappedFrom.deletedAfter || mappedTo.deletedBefore
    from = mappedFrom.pos
    to = mappedTo.pos
    if (from >= to) return { range: null, shortened: true }
  }
  return { range: { from, to }, shortened }
}

function locateAnchor(anchor: AnnotationAnchor, doc: ProseMirrorNode, root: RootEntry): AnnotationAnchor {
  const found = locateQuote(doc, root.index, root.position, anchor.quote)
  return { ...anchor, range: found?.range ?? null, intact: found?.intact ?? false }
}

/** 打开文档时按存着的原文逐条找回；别处的更新是事务，走 updateAnnotationAnchors。 */
export function createAnnotationAnchors(doc: ProseMirrorNode): AnnotationAnchors {
  const anchors = new Map<string, AnnotationAnchor>()
  doc.forEach((node, position, index) => {
    const blockId = readRootId(node)
    if (blockId === null) return
    for (const annotation of readRootAnnotations(node)) {
      if (!annotation.quote) continue
      anchors.set(annotation.id, locateAnchor({
        id: annotation.id, blockId, quote: annotation.quote, range: null, intact: false, kind: 'annotation',
        resolved: annotation.state === 'resolved', attached: true, earlier: [],
      }, doc, { node, index, position }))
    }
  })
  return anchors
}

/** 丢了原文的批注在这一段现在的文字里再找一次：先按丢失前的样子（新的在前），再按文档里存着的。 */
function recoverAnchor(anchor: AnnotationAnchor, doc: ProseMirrorNode, root: RootEntry, storedFirst: boolean): AnnotationAnchor {
  const fromStored = () => {
    const located = locateAnchor(anchor, doc, root)
    return located.range ? located : null
  }
  if (storedFirst) {
    const located = fromStored()
    if (located) return located
  }
  for (let index = anchor.earlier.length - 1; index >= 0; index -= 1) {
    const found = locateQuote(doc, root.index, root.position, anchor.earlier[index])
    if (found?.intact) return { ...anchor, ...found, earlier: anchor.earlier.slice(0, index) }
  }
  return fromStored() ?? anchor
}

/** 撤销把删掉的字插回来时，范围要恢复到删之前那么长；只认包含现在范围的那一处。 */
function restoreEarlierRange(anchor: AnnotationAnchor, doc: ProseMirrorNode, root: RootEntry): AnnotationAnchor {
  const { range } = anchor
  if (!range) return anchor
  for (const [index, quote] of anchor.earlier.entries()) {
    const found = locateQuote(doc, root.index, root.position, quote)
    if (found?.intact && found.range.from <= range.from && found.range.to >= range.to) {
      return { ...anchor, ...found, earlier: anchor.earlier.slice(0, index) }
    }
  }
  return anchor
}

function rootAt(roots: readonly RootEntry[], position: number): RootEntry | undefined {
  return roots.find(root => root.position < position && position < root.position + root.node.nodeSize)
}

/** 一次编辑之后的位置。没有改到的段落只平移，不读文字。 */
export function updateAnnotationAnchors(
  anchors: AnnotationAnchors,
  transaction: Transaction,
  before: ProseMirrorNode,
): AnnotationAnchors {
  const doc = transaction.doc
  const changed = findChangedRoots(before, doc)
  const afterById = new Map(changed.after.map(root => [readRootId(root.node), root]))
  const changedBefore = new Set(changed.before.map(root => readRootId(root.node)))
  const next = new Map<string, AnnotationAnchor>()
  const lostNow = new Set<string>()
  const history = isHistoryTransaction(transaction)

  for (const anchor of anchors.values()) {
    let current = anchor
    if (anchor.range) {
      const mapped = mapRange(anchor.range, transaction.mapping.maps)
      const touched = mapped.range
        && (rootAt(changed.after, mapped.range.from) ?? rootAt(changed.after, mapped.range.to))
      // 改过的段落要确认里面还有可以评论的字：转成代码块、只剩待审新增的字时，原文已经不在正文里。
      const range = mapped.range && touched && !captureDisplayedQuote(doc, mapped.range) ? null : mapped.range
      if (range === null || mapped.shortened) {
        const captured = captureDisplayedQuote(before, anchor.range)
        if (captured) current = { ...current, earlier: [...current.earlier, captured] }
      }
      if (range === null) lostNow.add(anchor.id)
      current = { ...current, range }
    }
    if (current.kind === 'annotation' && changedBefore.has(current.blockId)) current = { ...current, attached: false }
    next.set(current.id, current)
  }

  const storedChanged = new Set<string>()
  for (const root of changed.after) {
    const blockId = readRootId(root.node)
    if (blockId === null) continue
    for (const annotation of readRootAnnotations(root.node)) {
      if (!annotation.quote) continue
      const current = next.get(annotation.id)
      if (current?.quote !== annotation.quote) storedChanged.add(annotation.id)
      next.set(annotation.id, {
        ...(current ?? { id: annotation.id, range: null, intact: false, earlier: [] }),
        kind: 'annotation', blockId, quote: annotation.quote, resolved: annotation.state === 'resolved', attached: true,
      })
    }
  }

  for (const anchor of next.values()) {
    let current = anchor
    if (current.range === null) {
      const own = afterById.get(current.blockId)
      if (own) current = recoverAnchor(current, doc, own, storedChanged.has(current.id))
      // 拆段、换块类型可能整段替换节点，字还在但换了段落；只在同一次编辑里改到的段落中找。
      if (current.range === null && lostNow.has(current.id)) {
        for (const root of changed.after) {
          if (root === own) continue
          const quote = current.earlier[current.earlier.length - 1]
          const found = quote && locateQuote(doc, root.index, root.position, quote)
          if (!found?.intact) continue
          current = { ...current, ...found, earlier: current.earlier.slice(0, -1) }
          break
        }
      }
    } else if (history && current.earlier.length > 0) {
      const root = rootAt(changed.after, current.range.from)
      if (root) current = restoreEarlierRange(current, doc, root)
    }
    // 正在写的批注不在文档里，没有“搬到另一段”这一步，直接跟着字换段落。
    if (current.kind === 'draft' && current.range) {
      const root = rootAt(changed.after, current.range.from)
      const blockId = root && readRootId(root.node)
      if (blockId && blockId !== current.blockId) current = { ...current, blockId }
    }
    if (current !== anchor) next.set(current.id, current)
  }
  return next
}

/** 开始写一条带原文的批注时登记，正文变化时与已保存的批注一起跟踪。 */
export function trackDraftAnchor(anchors: AnnotationAnchors, doc: ProseMirrorNode, draft: AnnotationDraftAnchor): AnnotationAnchors {
  const next = new Map(anchors)
  let anchor: AnnotationAnchor = {
    ...draft, range: null, intact: false, kind: 'draft', resolved: false, attached: true, earlier: [],
  }
  doc.forEach((node, position, index) => {
    if (readRootId(node) === draft.blockId) anchor = locateAnchor(anchor, doc, { node, index, position })
  })
  next.set(draft.id, anchor)
  return next
}

export function forgetDraftAnchor(anchors: AnnotationAnchors, id: string): AnnotationAnchors {
  if (anchors.get(id)?.kind !== 'draft') return anchors
  const next = new Map(anchors)
  next.delete(id)
  return next
}
