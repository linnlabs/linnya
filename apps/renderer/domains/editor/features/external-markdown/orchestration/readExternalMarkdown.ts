import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode, Slice } from '@tiptap/pm/model'
import type { MarkdownSerializer } from 'prosemirror-markdown'
import { serializeMarkdownImageWithTarget } from '@app/schemas'
import { createMarkdownSerializer } from '../../../../../shared/utils/markdownSerializer'
import { buildEditorMarkdownSerializerLabels } from '../../../functions/markdownSerializerLabels'
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage'
import { readAcceptedRoots } from '../../Revision/runtime'
import type { ExternalMarkdownSummary } from '../definitions/externalMarkdown'
import { prepareExternalRoots } from '../functions/prepareExternalRoots'
import { imageFileLookup } from './imageFileCache'

export interface ExternalProjection {
  /** 接受修订、去掉批注、去掉没有文件的图片之后的内容。 */
  readonly doc: ProseMirrorNode
  /** “接受后”的根块，批注与图片原样；Linnya 内部粘贴用它。 */
  readonly acceptedRoots: readonly ProseMirrorNode[]
  readonly markdown: string
  readonly summary: ExternalMarkdownSummary
  /** 新建一个外部用序列化器（图片写本机路径）；富文本 HTML 由它的结果渲染。 */
  readonly createSerializer: () => MarkdownSerializer
}

export function sliceRoots(slice: Slice): ProseMirrorNode[] {
  const roots: ProseMirrorNode[] = []
  slice.content.forEach(node => roots.push(node))
  return roots
}

/** 选区内容复制给外部应用时得到的文字；剪贴板与“Markdown 原文”弹窗共用，保证两边一致。 */
export function readExternalMarkdown(editor: Editor, slice: Slice): ExternalProjection {
  const roots = sliceRoots(slice)
  const accepted = readAcceptedRoots(editor, roots)
  const lookup = imageFileLookup(editor)
  const external = prepareExternalRoots(accepted.roots, lookup)
  const doc = editor.state.schema.topNodeType.create(null, external.roots)
  const labels = buildEditorMarkdownSerializerLabels(resolveCurrentEditorMessage)
  const createSerializer = (): MarkdownSerializer => {
    // 剪贴板不转义特殊字符，外部应用读 text/plain 时不会看到多余的反斜杠。
    const serializer = createMarkdownSerializer({ escapeSpecialChars: false, labels })
    serializer.nodes.imageBlock = (state, node) => {
      const path = typeof node.attrs.src === 'string' ? lookup(node.attrs.src) : null
      if (!path) throw new Error('外部图片缺少本机路径：没有文件的图片应在 prepareExternalRoots 中已去掉')
      state.write(serializeMarkdownImageWithTarget(node.attrs.caption ?? '', path))
      state.closeBlock(node)
    }
    return serializer
  }
  return {
    doc,
    acceptedRoots: accepted.roots,
    markdown: createSerializer().serialize(doc),
    summary: {
      blocks: roots.length,
      pendingBlocks: accepted.pendingBlocks,
      images: external.images,
      missingImages: external.missingImages,
      annotations: external.annotations,
    },
    createSerializer,
  }
}
