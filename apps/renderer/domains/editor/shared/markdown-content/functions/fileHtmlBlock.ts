import { MarkdownHtmlBlock } from '@linnya/markdown-document-core'
import { watchMarkdownPlaceholders } from './markdownPlaceholders'
import { renderMarkdownHtmlBlock } from './markdownHtmlDisplay'

/** 独立文件与工作区共用 HTML 显示策略，正文 schema 归 portable core。 */
export const FileHtmlBlock = MarkdownHtmlBlock.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = renderMarkdownHtmlBlock(node.attrs.source, 'file', document)
      return { dom, destroy: watchMarkdownPlaceholders(dom) }
    }
  },
})
