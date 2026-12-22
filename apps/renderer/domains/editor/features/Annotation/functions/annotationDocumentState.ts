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
  if (stored === null || stored === undefined || (Array.isArray(stored) && stored.length === 0)) return NO_ANNOTATIONS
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
