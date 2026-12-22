import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { EditorState, Transaction } from 'prosemirror-state'
import {
  MarkdownAnnotationsSchema,
  type MarkdownAnnotation,
} from '@app/schemas'

export interface DocumentOwnedAnnotation extends MarkdownAnnotation {
  readonly blockId: string
}

interface RootBlockLocation {
  readonly node: ProseMirrorNode
  readonly position: number
}

function findRootBlock(state: EditorState, blockId: string): RootBlockLocation | null {
  let location: RootBlockLocation | null = null
  state.doc.forEach((node, position) => {
    if (location || node.type.name !== 'rootBlock' || node.attrs.id !== blockId) return
    location = { node, position }
  })
  return location
}

const NO_ANNOTATIONS: readonly MarkdownAnnotation[] = []
const parsedAnnotations = new WeakMap<object, readonly MarkdownAnnotation[]>()

/**
 * 一个根块上的批注。节点属性不可变，同一个数组只校验一次：
 * 每次按键都会重新读全文的批注，批注多时重复校验会拖慢输入。
 */
export function readRootAnnotations(root: ProseMirrorNode): readonly MarkdownAnnotation[] {
  const stored: unknown = root.attrs.annotations
  if (stored === null || stored === undefined) return NO_ANNOTATIONS
  if (typeof stored !== 'object') return MarkdownAnnotationsSchema.parse(stored)
  const cached = parsedAnnotations.get(stored)
  if (cached) return cached
  const annotations = MarkdownAnnotationsSchema.parse(stored)
  parsedAnnotations.set(stored, annotations)
  return annotations
}

/** 从 ProseMirror 文档派生 Annotation read model；不再访问旁路数据库。 */
export function readAnnotationsFromDocument(
  doc: ProseMirrorNode
): DocumentOwnedAnnotation[] {
  const annotations: DocumentOwnedAnnotation[] = []
  doc.forEach(node => {
    if (node.type.name !== 'rootBlock' || typeof node.attrs.id !== 'string') return
    for (const annotation of readRootAnnotations(node)) {
      annotations.push({ ...annotation, blockId: node.attrs.id })
    }
  })
  return annotations
}

/**
 * 生成一次 rootBlock attrs transaction。
 *
 * Annotation 与正文属于同一个文档版本，因此写入必须与普通编辑走同一条
 * ProseMirror transaction/自动保存链路。
 */
export function replaceRootBlockAnnotations(
  state: EditorState,
  blockId: string,
  annotations: readonly MarkdownAnnotation[]
): Transaction {
  const location = findRootBlock(state, blockId)
  if (!location) {
    throw new Error(`[Annotation] 找不到 rootBlock: ${blockId}`)
  }

  return writeRootAnnotations(state.tr, location.position, annotations)
}

/**
 * 写一段的批注。评论不进正文的撤销历史：用户撤销的是自己打的字，不该连带去掉评论。
 * 不标成内部事务，写完照常自动保存。只改这一项属性，不重建节点。
 */
export function writeRootAnnotations(
  transaction: Transaction,
  position: number,
  annotations: readonly MarkdownAnnotation[]
): Transaction {
  return transaction
    .setNodeAttribute(position, 'annotations', MarkdownAnnotationsSchema.parse(annotations))
    .setMeta('addToHistory', false)
}

/**
 * 远端文档只比基线多出批注时，返回这些批注；还有其他差异时返回 null。
 * 与基线比较而不是与当前编辑器比较，用户刚删掉的旧批注才不会被当成新增带回来。
 * 新批注必须排在旧批注之后：恢复历史版本时可能插在前面，追加会改掉原来的顺序。
 */
export function readAddedAnnotations(
  base: ProseMirrorNode,
  remote: ProseMirrorNode
): DocumentOwnedAnnotation[] | null {
  if (base.childCount !== remote.childCount) return null
  const added: DocumentOwnedAnnotation[] = []
  for (let index = 0; index < base.childCount; index += 1) {
    const before = base.child(index)
    const after = remote.child(index)
    if (after.eq(before)) continue
    const blockId: unknown = after.attrs.id
    if (typeof blockId !== 'string') return null
    const knownCount = readRootAnnotations(before).length
    const annotations = readRootAnnotations(after)
    const withoutAdded = after.type.create(
      { ...after.attrs, annotations: annotations.slice(0, knownCount) }, after.content, after.marks
    )
    if (!withoutAdded.eq(before)) return null
    added.push(...annotations.slice(knownCount).map(annotation => ({ ...annotation, blockId })))
  }
  return added
}

/**
 * 把已落库的批注追加到所在段落，不改正文；段落已被用户删除时，放弃该段的批注。
 * 只改这一项属性而不重建节点：待处理表格的结构锁靠节点装饰定位，重建节点会让它失效。
 */
export function appendCommittedAnnotations(
  transaction: Transaction,
  added: readonly DocumentOwnedAnnotation[]
): Transaction {
  transaction.doc.forEach((node, position) => {
    const incoming = added.filter(annotation => annotation.blockId === node.attrs.id)
    if (incoming.length === 0) return
    transaction.setNodeAttribute(position, 'annotations', MarkdownAnnotationsSchema.parse([
      ...(node.attrs.annotations ?? []),
      ...incoming.map(({ blockId: _blockId, ...annotation }) => annotation),
    ]))
  })
  return transaction
}
