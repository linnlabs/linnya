import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { MarkdownAnnotationsSchema } from '@app/schemas'
import type { ImageFileLookup } from '../definitions/externalMarkdown'

export interface ExternalRoots {
  readonly roots: ProseMirrorNode[]
  readonly images: number
  readonly missingImages: number
  readonly annotations: number
}

/** 图片只能独占一个根块；没有根块包裹的编辑器里图片就在顶层。 */
export function readRootImage(root: ProseMirrorNode): ProseMirrorNode | null {
  if (root.type.name === 'imageBlock') return root
  return root.firstChild?.type.name === 'imageBlock' ? root.firstChild : null
}

/**
 * 外部应用读不到 Linnya 的批注与图片引用，这里把它们换成外部能用的形态：
 * - 批注是本文档的协作记录，不进外部文字（Markdown 里会写成一段 HTML 注释）；
 * - 图片要有本机文件才能写成路径；查过没有文件的整块不写，交给调用方说明。
 * 输入应已是“接受后”的根块。图片只能独占一个根块，不会出现在行内。
 */
export function prepareExternalRoots(roots: readonly ProseMirrorNode[], lookup: ImageFileLookup): ExternalRoots {
  const prepared: ProseMirrorNode[] = []
  let images = 0
  let missingImages = 0
  let annotations = 0
  for (const root of roots) {
    const image = readRootImage(root)
    if (image) {
      const src = typeof image.attrs.src === 'string' ? image.attrs.src : ''
      if (!lookup(src)) { missingImages += 1; continue }
      images += 1
    }
    const rootAnnotations = root.type.name === 'rootBlock'
      ? MarkdownAnnotationsSchema.parse(root.attrs.annotations ?? [])
      : []
    annotations += rootAnnotations.length
    prepared.push(rootAnnotations.length === 0
      ? root
      : root.type.create({ ...root.attrs, annotations: [] }, root.content, root.marks))
  }
  return { roots: prepared, images, missingImages, annotations }
}
