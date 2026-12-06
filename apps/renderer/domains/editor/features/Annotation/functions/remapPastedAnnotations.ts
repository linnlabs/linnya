import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { MarkdownAnnotationsSchema } from '@app/schemas'
import { generateannotationId, generatePrefixedId } from '../../../../../shared/utils/idUtils'

function remap(node: ProseMirrorNode): ProseMirrorNode {
  if (node.type.name !== 'rootBlock') return node
  const annotations = MarkdownAnnotationsSchema.parse(node.attrs.annotations ?? [])
  if (annotations.length === 0) return node
  // 批注身份在一篇文档内唯一；粘贴出的是一份副本（复制或剪切再粘贴都一样），换新编号，内容与时间照旧。
  const copies = annotations.map(annotation => ({
    ...annotation,
    id: generateannotationId(),
    replies: annotation.replies.map(reply => ({ ...reply, id: generatePrefixedId('anno-reply') })),
  }))
  return node.type.create({ ...node.attrs, annotations: copies }, node.content, node.marks)
}

/** 只有 Linnya 内部粘贴会带着批注进来（DOM 不携带批注），由内部粘贴入口调用。 */
export function remapPastedAnnotations(slice: Slice): Slice {
  return new Slice(Fragment.fromArray(slice.content.content.map(remap)), slice.openStart, slice.openEnd)
}
