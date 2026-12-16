import { DOMSerializer } from '@tiptap/pm/model'
import { MarkdownDocumentImage } from '@linnya/markdown-document-core'
import { remoteImageUrl } from '@/shared/utils/remoteImage'
import { markdownImagePlaceholder, watchMarkdownPlaceholders } from './markdownPlaceholders'

/** 仅替换 NodeView。剪贴板仍由原 schema 写出 img 的 src、alt、title 和徽章链接。 */
export const FileImage = MarkdownDocumentImage.configure({ allowBase64: true }).extend({
  addNodeView() {
    return ({ node }) => {
      const url = remoteImageUrl(node.attrs.src)
      if (!url) {
        const dom = DOMSerializer.fromSchema(node.type.schema).serializeNode(node)
        if (!(dom instanceof HTMLImageElement)) throw new Error('图片节点必须序列化为 img')
        return { dom }
      }
      // 徽章保留外层链接的点击语义；普通图片在浏览器中打开原图。
      const target = remoteImageUrl(node.attrs.linkHref) ?? url
      const dom = markdownImagePlaceholder(target, node.attrs.alt)
      return {
        dom,
        destroy: watchMarkdownPlaceholders(dom),
        stopEvent: event => event.type === 'click' || event.type === 'auxclick' || event.type === 'keydown',
      }
    }
  },
})
