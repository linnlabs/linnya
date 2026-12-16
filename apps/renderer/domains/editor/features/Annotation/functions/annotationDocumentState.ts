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

/** 从 ProseMirror 文档派生 Annotation read model；不再访问旁路数据库。 */
export function readAnnotationsFromDocument(
  doc: ProseMirrorNode
): DocumentOwnedAnnotation[] {
  const annotations: DocumentOwnedAnnotation[] = []
  doc.forEach(node => {
    if (node.type.name !== 'rootBlock' || typeof node.attrs.id !== 'string') return
    const blockAnnotations = MarkdownAnnotationsSchema.parse(node.attrs.annotations ?? [])
    for (const annotation of blockAnnotations) {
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

  const validated = MarkdownAnnotationsSchema.parse(annotations)
  return state.tr.setNodeMarkup(location.position, undefined, {
    ...location.node.attrs,
    annotations: validated,
  })
}

/**
 * 远端文档只比基线多出批注时，返回这些批注；还有其他差异时返回 null。
 * 与基线比较而不是与当前编辑器比较，用户刚删掉的旧批注才不会被当成新增带回来。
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
    const knownIds = new Set(
      MarkdownAnnotationsSchema.parse(before.attrs.annotations ?? []).map(annotation => annotation.id)
    )
    const annotations = MarkdownAnnotationsSchema.parse(after.attrs.annotations ?? [])
    const known = annotations.filter(annotation => knownIds.has(annotation.id))
    const withoutAdded = after.type.create({ ...after.attrs, annotations: known }, after.content, after.marks)
    if (!withoutAdded.eq(before)) return null
    for (const annotation of annotations) {
      if (!knownIds.has(annotation.id)) added.push({ ...annotation, blockId })
    }
  }
  return added
}

/**
 * 把已落库的批注追加到当前编辑器，不改正文，也不进入撤销历史。
 * 所在段落已被用户删除时，放弃该段的批注。
 */
export function appendCommittedAnnotations(
  state: EditorState,
  added: readonly DocumentOwnedAnnotation[]
): Transaction {
  const transaction = state.tr.setMeta('internal', true).setMeta('addToHistory', false)
  state.doc.forEach((node, position) => {
    const incoming = added.filter(annotation => annotation.blockId === node.attrs.id)
    if (incoming.length === 0) return
    transaction.setNodeMarkup(position, undefined, {
      ...node.attrs,
      annotations: MarkdownAnnotationsSchema.parse([
        ...(node.attrs.annotations ?? []),
        ...incoming.map(({ blockId: _blockId, ...annotation }) => annotation),
      ]),
    })
  })
  return transaction
}
