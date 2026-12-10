import { renderWorkspaceTextBlock } from '@linnya/markdown-document-core/workspace-presentation'
import { Node } from '@tiptap/core'
import { DOMParser as PMDOMParser } from '@tiptap/pm/model'
import { createTextBlockAttributes } from './functions/createTextBlockAttributes'

// 展开 <blockquote> 内的 <p>/<div>，过滤纯空白，返回 Fragment
const parseInlineContent = (domNode, schema) => {
  const fragment = document.createDocumentFragment();

  const appendChildNodes = (node) => {
    node.childNodes.forEach(child => {
      // 1: element, 3: text
      if (child.nodeType === 1 && ['P', 'DIV'].includes(child.nodeName)) {
        appendChildNodes(child);
      } else if (child.nodeType === 3 && !child.textContent.trim()) {
        // 跳过纯空白文本
      } else {
        fragment.appendChild(child.cloneNode(true));
      }
    });
  };

  appendChildNodes(domNode);

  return PMDOMParser.fromSchema(schema)
    .parseSlice(fragment, { preserveWhitespace: 'full' })
    .content;
};

/**
 * QuoteBlock 扩展
 * 实现引用块功能，支持 Markdown 语法 > 
 */
export const QuoteBlock = Node.create({
  name: 'quoteBlock',
  
  // 设置为块级节点，可以包含内联内容
  content: 'inline*',
  
  // 定义特性
  defining: true,
  selectable: true,
  draggable: false,
  
  // 添加选项
  addOptions() {
    return {
      HTMLAttributes: {
        class: 'quote-block',
      },
    }
  },
  
  // 添加属性
  addAttributes() {
    return createTextBlockAttributes('quote')
  },

  // 定义节点的HTML结构
  renderHTML({ node }) {
    return renderWorkspaceTextBlock(node, document)
  },
  
  // 从HTML解析节点
  parseHTML() {
    return [
      {
        tag: 'div[data-node-type="quoteBlock"]',
      },
      {
        tag: 'div[data-type="quote-block"]',
      },
      {
        tag: 'blockquote',
        priority: 50,
        getContent: (domNode, schema) => parseInlineContent(domNode, schema),
      },
    ]
  },
  
  // 添加命令
  addCommands() {
    return {
      // 设置当前节点为引用块
      setQuoteBlock: () => ({ commands }) => {
        return commands.setNode(this.name);
      },
      
      // 更新空状态
      updateEmptyState: (isEmpty) => ({ commands }) => {
        return commands.updateAttributes(this.name, { isEmpty });
      }
    };
  },
  
  // 添加键盘快捷键
  addKeyboardShortcuts() {
    return {
      'Mod-Alt-9': () => this.editor.commands.toggleQuoteBlock(),
    }
  },
})

export default QuoteBlock
