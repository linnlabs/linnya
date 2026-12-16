import { Node } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { restoreDetachedHtmlDraft } from './htmlSourceDraft'
import { generateBlockId } from '../../../../shared/utils/idUtils'
import { watchMarkdownPlaceholders } from '../../shared/markdown-content/functions/markdownPlaceholders'
import { renderMarkdownHtmlBlock } from '../../shared/markdown-content/functions/markdownHtmlDisplay'

/** 历史、编辑器和打印共用显示规则。没有 contentDOM，展开折叠等 DOM 变化不能写入文档。 */
export const HtmlBlock = Node.create({
  name: 'htmlBlock',
  atom: true,
  isolating: true,
  selectable: true,
  addAttributes() {
    return {
      id: { default: () => generateBlockId(), rendered: false },
      blockType: { default: 'html', rendered: false },
      source: { rendered: false, validate: 'string' },
    }
  },
  renderText: ({ node }) => node.attrs.source,
  renderHTML: ({ node }) => renderMarkdownHtmlBlock(node.attrs.source, 'workspace', document),
  addProseMirrorPlugins() {
    return [new Plugin({
      view: view => {
        restoreDetachedHtmlDraft(this.editor, view)
        return { update: next => restoreDetachedHtmlDraft(this.editor, next) }
      },
    })]
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div')
      dom.contentEditable = 'false'
      dom.append(renderMarkdownHtmlBlock(node.attrs.source, 'workspace', document))
      dom.dataset.nodeType = node.type.name
      dom.dataset.blockId = node.attrs.id
      dom.dataset.blockType = node.attrs.blockType
      return {
        dom,
        destroy: watchMarkdownPlaceholders(dom),
        stopEvent: event => event.target instanceof Element && !!event.target.closest('summary,a,[role=link],.html-source-editor'),
      }
    }
  },
})
