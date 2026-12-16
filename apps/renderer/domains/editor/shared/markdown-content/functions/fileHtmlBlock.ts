import { MarkdownHtmlBlock } from '@linnya/markdown-document-core'
import { renderMarkdownHtmlBlock } from './markdownHtmlDisplay'

/** 独立文件沿用自己的图片加载策略，正文 schema 归 portable core。 */
export const FileHtmlBlock = MarkdownHtmlBlock.extend({
  addNodeView() {
    return ({ node }) => ({ dom: renderMarkdownHtmlBlock(node.attrs.source, 'file', document) })
  },
})
