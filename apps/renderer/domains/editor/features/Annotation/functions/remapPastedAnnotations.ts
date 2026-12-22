import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorState } from '@tiptap/pm/state'
import type { MarkdownAnnotation } from '@app/schemas'
import { generateannotationId, generatePrefixedId } from '../../../../../shared/utils/idUtils'
import { readKnownAnnotation } from '../extensions/AnnotationAnchorExtension'
import { readRootAnnotations } from './annotationDocumentState'

function copyWithNewIds(annotation: MarkdownAnnotation): MarkdownAnnotation {
  return {
    ...annotation,
    id: generateannotationId(),
    replies: annotation.replies.map(reply => ({ ...reply, id: generatePrefixedId('anno-reply') })),
  }
}

/**
 * 粘贴进来的批注用什么编号。只有 Linnya 内部粘贴会带着批注进来（DOM 不携带批注），由内部粘贴和创建副本调用。
 *
 * 编号在一篇文档内唯一：原来那条还在，或来自别的文档，粘贴出的就是副本，换新编号，内容与时间照旧。
 * 本文档里剪走再粘贴是搬动，编号留着，否则后端会以为原来那条随内容一起删掉了，在列表里多留一条。
 * `target` 是粘贴内容将要落进去的正文，要先去掉会被它替换的选中内容。
 */
export function remapPastedAnnotations(slice: Slice, state: EditorState, target: ProseMirrorNode = state.doc): Slice {
  const used = new Set<string>()
  target.forEach(root => { for (const annotation of readRootAnnotations(root)) used.add(annotation.id) })
  const remap = (node: ProseMirrorNode): ProseMirrorNode => {
    if (node.type.name !== 'rootBlock' || readRootAnnotations(node).length === 0) return node
    const annotations = readRootAnnotations(node).flatMap(annotation => {
      const known = used.has(annotation.id) ? null : readKnownAnnotation(state, annotation.id)
      if (!known) return copyWithNewIds(annotation)
      // 剪走以后还能在列表里回复、修改、删除，放回来的是最新的样子，不是剪贴板里那份旧的；删掉的不复活。
      return known.removed ? [] : known.annotation
    })
    return node.type.create({ ...node.attrs, annotations }, node.content, node.marks)
  }
  return new Slice(Fragment.fromArray(slice.content.content.map(remap)), slice.openStart, slice.openEnd)
}
